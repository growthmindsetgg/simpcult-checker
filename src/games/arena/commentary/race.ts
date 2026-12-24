/**
 * The Derby race call: who leads, who is coming from the back, the gaps, the overtakes, the laps,
 * the late surges, the photo and the result with its true margin. Everything is read off the
 * show's own clock (timeline.raceFrame) at the moment a line is said, so a line is always true on
 * air and never knows the future: the finishing order, the race's shape and the photo flag are
 * only read once the winner has hit the line.
 *
 * How hot each line is: COMMENTARY.intensity.race (config.ts), read by each draft at the moment it
 * is said: the phase of the race then (the first lap, the running, from the final turn), and the
 * context (locked together, a runaway, the straight). The public facts the call also uses: the
 * favourite and the outsiders (the lineup's odds). At the line: whether the winner led all the way
 * and where it was at the bell (the race so far), and the official placings (the script's order).
 *
 * The two-person booth (booth.ts): the caller has the race, the analyst comes in now and then in
 * the running (after the early pace, a lead change, a run from the back, the leader going clear, a
 * late run, a fade; a word in a lull; an answer when the caller hands over), each line true when
 * said, and never from the final turn on: the caller has the finish to itself.
 */
import type { Lineup, RaceScript } from "../engine";
import { RACE, raceFrame, showDuration, type RaceFrame } from "../ui/timeline";
import { photoPlanOf } from "../ui/three/molandak/photo";
import { COMMENTARY } from "./config";
import { fnv, heatOf, lengthsOf, numWord, ordWord, rng, schedule, seedOf, weavePick, type Call, type CallKind, type CommentaryOpts, type Draft, type Intensity, type Slot } from "./core";
import { lengthsWords, photoLengthsWords } from "./lengths";
import { RACE_LINES, RACE_TIERS } from "./raceLines";
import { crewVars, stamp, twoHanded, type Woven } from "./booth";

const STEP = 250;

/** the analyst's reaction to a call, by the call's pool (booth.ts weaves it into the silence after it) */
const REACT: Readonly<Record<string, string>> = {
  early: "colour.early",
  "early.level": "colour.early",
  lead: "colour.lead",
  "lead.fav": "colour.lead.fav",
  "lead.outsider": "colour.lead.outsider",
  move: "colour.move",
  "move.last": "colour.move",
  gap: "colour.gap",
  surge: "colour.surge",
  "surge.field": "colour.surge",
  fade: "colour.fade",
};
/** the calls the analyst gasps at before thinking ("Oh, hello!") */
const GASP: ReadonlySet<string> = new Set(["lead", "lead.fav", "lead.outsider", "move", "move.last", "surge", "surge.field"]);
/** the action that may cut the analyst off mid-thought */
const CUTS_OFF: ReadonlySet<string> = new Set(["lead", "lead.fav", "lead.outsider", "pass", "move", "move.last", "closing", "gap", "bunch"]);
/** the analyst's read of the race (an answer to the caller) holds for this long after it's asked (ms, show clock) */
const READ_HOLD_MS = 3500;
/** a leader this far clear (lengths) is "the one to catch" in the analyst's read */
const READ_CLEAR = 1.5;

/** after these lines, the viewer's pick may get a mention */
const PICK_AFTER: ReadonlySet<CallKind> = new Set(["off", "early", "order", "lead", "duel", "lap", "bell", "gap", "closing", "move", "pass", "fade", "turn", "bunch"]);

export function raceCalls(script: RaceScript, lineup: Lineup, opts: CommentaryOpts = {}): Call[] {
  const C = COMMENTARY.race;
  const n = script.splits.length;
  if (n < 2) return [];
  const pace = Math.max(0.25, opts.pace ?? 1);
  const L = opts.lengthsPerRace ?? C.lengthsPerRace;
  // the move, closing and surge thresholds below were tuned on the 270-length oval: scale them so a
  // move on the bigger track is the same move
  const K = L / C.tunedLengths;
  const laps = Math.max(1, script.laps ?? 1);
  const end = showDuration(script);
  const seed = seedOf(script);
  const t0 = RACE.introMs;
  const name = (i: number) => lineup.entrants[i]?.name ?? `Runner ${i + 1}`;
  const trip = laps === 1 ? "one lap" : `${numWord(laps)} laps`;

  const cache = new Map<number, RaceFrame>();
  const fr = (ms: number): RaceFrame => {
    const k = Math.round(ms);
    let f = cache.get(k);
    if (!f) cache.set(k, (f = raceFrame(script, k)));
    return f;
  };
  const gapL = (f: RaceFrame, a: number, b: number) => Math.max(0, (f.progress[a] - f.progress[b]) * L);
  const rankOf = (f: RaceFrame, lane: number) => f.positions.indexOf(lane);
  const lead = (f: RaceFrame) => Math.max(...f.progress);
  /** the first show ms at which `pred` holds (it must stay true once true), to a few µs */
  const first = (pred: (f: RaceFrame) => boolean, lo: number = t0, hi: number = end): number => {
    if (!pred(raceFrame(script, hi))) return Infinity;
    for (let k = 0; k < 40 && hi - lo > 0.001; k++) {
      const mid = (lo + hi) / 2;
      if (pred(raceFrame(script, mid))) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  const crossAt = (k: number) => first((f) => f.finished.length >= k);
  const wc = crossAt(1);
  if (!Number.isFinite(wc)) return [];

  /** the phase of the race in frame f: 0 the first lap, 1 the running, 2 from the final turn */
  const firstLap = laps >= 2 ? 1 / laps : 1 / 3;
  const phaseOf = (f: RaceFrame): 0 | 1 | 2 => (lead(f) >= C.turnAt ? 2 : lead(f) < firstLap ? 0 : 1);
  /** how hot a line from `key` is at frame f (COMMENTARY.intensity.race) */
  const heat = (key: string, f: RaceFrame): Intensity => heatOf(COMMENTARY.intensity.race, key, phaseOf(f));
  // the odds (public): the favourite is the single heaviest weight, an outsider well under an even chance
  const weights = lineup.entrants.slice(0, n).map((e) => e.weight);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const top = Math.max(...weights);
  const fav = weights.filter((x) => x === top).length === 1 ? weights.indexOf(top) : -1;
  const outsider = (lane: number) => weights[lane] !== undefined && weights[lane] / total < C.outsiderShare / n;

  const level = C.levelLengths;
  const slots: Slot[] = [];
  const add = (at: number, kind: CallKind, priority: number, defer: number, write: (t: number) => Draft | null, key?: string, keyGap?: number, air?: readonly [number, number]) => {
    if (Number.isFinite(at)) slots.push({ at, kind, priority, defer, write, key, keyGap, air });
  };
  /** the pool for a gap between the top two: ".level" when locked together, ".wide" when well clear */
  const shade = (pool: string, g: number) => (g < level && RACE_LINES[`${pool}.level`] ? `${pool}.level` : g >= C.wideLengths && RACE_LINES[`${pool}.wide`] ? `${pool}.wide` : pool);
  /** a moment's heat key: its pool, or "pool:wide" when a pool with no ".wide" lines fires well clear */
  const keyOf = (pool: string, g: number) => (g >= C.wideLengths && !pool.endsWith(".wide") ? `${pool}:wide` : pool);
  /** a draft about the top two at t (level → the ".level" pool, well clear → ".wide") */
  const topTwo = (t: number, pool: string, extra: Record<string, string> = {}): Draft | null => {
    const f = fr(t);
    if (f.finished.length) return null;
    const a = f.positions[0];
    const b = f.positions[1];
    const g = gapL(f, a, b);
    const p = shade(pool, g);
    return { pool: p, vars: { a: name(a), b: name(b), gap: lengthsWords(g), ...extra }, lane: a, other: b, lengths: g, intensity: heat(keyOf(p, g), f) };
  };

  /* ── the off and the early pace ── */
  add(Math.max(0, t0 - 200), "off", 9, 300, (t) => {
    const pool = n === 2 ? "off2" : "off";
    return { pool, vars: n === 2 ? { a: name(0), b: name(1), trip } : { n: numWord(n), trip }, intensity: heat(pool, fr(t)) };
  });
  add(t0 + 2600, "early", 5, 2500, (t) => topTwo(t, "early"));

  /* ── the running order, now and then (fills the quiet stretches) ── */
  for (let t = t0 + 6000; t < wc - 5000; t += 1000) {
    add(t, "order", 1, 0, (at) => {
      const f = fr(at);
      if (f.finished.length) return null;
      const P = f.positions;
      const [a, b, c] = P;
      const z = P[n - 1];
      const g = gapL(f, a, b);
      const pool = n >= 4 ? "order" : n === 3 ? "order3" : "order2";
      const vars: Record<string, string> = { a: name(a), b: name(b), gap: lengthsWords(g) };
      if (n >= 3) {
        vars.c = name(c);
        vars.z = name(z);
        vars.gapz = lengthsWords(gapL(f, a, z));
      }
      const p = shade(pool, g);
      return { pool: p, vars, lane: a, other: b, lengths: g, intensity: heat(p, f) };
    });
  }

  /* ── walk the race: lead changes, passes, moves from the back, gaps, bunches, surges ── */
  type Sample = { ms: number; f: RaceFrame; rank: number[] };
  const S: Sample[] = [];
  for (let ms = t0; ms < wc; ms += STEP) {
    const f = fr(ms);
    const rank = new Array<number>(n);
    f.positions.forEach((l, k) => (rank[l] = k));
    S.push({ ms, f, rank });
  }
  const holdK = Math.max(1, Math.round(C.leadHoldMs / STEP));
  let shown = S.length > 6 ? S[6].f.positions[0] : 0;
  /** the runners that have led (a favourite or an outsider taking the lead is news the first time) */
  const led = new Set<number>([shown]);
  let cand = -1;
  let candK = 0;
  const lastPass = new Array<number>(n).fill(-1e9);
  const lastMove = new Array<number>(n).fill(-1e9);
  const lastSurge = new Array<number>(n).fill(-1e9);
  const lastFade = new Array<number>(n).fill(-1e9);
  let lastClosing = -1e9;
  const gapDone = new Set<string>();
  const bunchLap = new Set<number>();
  const back = Math.ceil(n / 2);
  const lateFrom = Math.max(0.62, (laps - 1) / laps);

  for (let k = 6; k < S.length; k++) {
    const { ms, f, rank } = S[k];
    const P = f.positions;
    const ldr = P[0];
    // a lead change, once held
    if (ldr !== shown) {
      if (ldr !== cand) {
        cand = ldr;
        candK = k;
      } else if (k - candK >= holdK) {
        const x = cand;
        const prev = shown;
        const late = lead(f) >= C.turnAt;
        // the favourite, or an outsider, hitting the front for the first time
        const news = led.has(x) ? "" : x === fav ? "lead.fav" : outsider(x) ? "lead.outsider" : "";
        led.add(x);
        add(ms, "lead", late ? 8 : 7, late ? 900 : 2000, (t) => {
          const g = fr(t);
          if (g.finished.length || g.positions[0] !== x) return null;
          const second = g.positions[1];
          const d = gapL(g, x, second);
          if (d < level) return { pool: "duel", kind: "duel", vars: { a: name(x), b: name(second) }, lane: x, other: second, lengths: d, intensity: heat("duel", g) };
          // from the final turn (at the moment it is said) it is a race-winning move
          const pool = lead(g) >= C.turnAt ? "lead.late" : news || "lead";
          return { pool, vars: { a: name(x), b: name(prev), gap: lengthsWords(gapL(g, x, prev)) }, lane: x, other: prev, lengths: gapL(g, x, prev), intensity: heat(pool, g) };
        });
        shown = x;
        cand = -1;
      }
    } else cand = -1;

    // passes into second or third
    if (n >= 3 && k >= 8) {
      for (let q = 1; q <= Math.min(2, n - 2); q++) {
        const x = P[q];
        if (S[k - 2].rank[x] !== q || S[k - 8].rank[x] <= q || ms - lastPass[x] < 1000) continue;
        const was = S[k - 8].rank;
        let y = -1;
        for (let l = 0; l < n; l++) if (l !== x && was[l] < was[x] && rank[l] > q && (y < 0 || rank[l] < rank[y])) y = l;
        // the two only drew level for an instant: nobody watching saw a pass
        if (y < 0 || !S.slice(k - 8, k - 2).some((s) => gapL(s.f, y, x) >= C.passLengths)) continue;
        lastPass[x] = ms;
        add(ms, "pass", 5, 1000, (t) => {
          const g = fr(t);
          if (g.finished.length || g.positions[q] !== x || rankOf(g, y) <= q) return null;
          return { pool: "pass", vars: { a: name(x), b: name(y), place: ordWord(q) }, lane: x, other: y, place: q, intensity: heat("pass", g) };
        }, `pass:${x}`, 3000);
      }
    }

    // coming from the back: from the back half into the front half, gaining on the leader
    if (n >= 4 && k >= 24) {
      const then = S[k - 24];
      for (let x = 0; x < n; x++) {
        const now = rank[x];
        const was = then.rank[x];
        if (now === 0 || was < back || now > back - 1 || was - now < 2 || ms - lastMove[x] < 2000) continue;
        const gained = gapL(then.f, then.f.positions[0], x) - gapL(f, ldr, x);
        if (gained < 1 * K) continue;
        lastMove[x] = ms;
        const fromLast = was === n - 1;
        add(ms, "move", 6, 1200, (t) => {
          const g = fr(t);
          const r = rankOf(g, x);
          if (g.finished.length || r <= 0 || r > back - 1) return null;
          const pool = fromLast ? "move.last" : "move";
          return { pool, vars: { a: name(x), place: ordWord(r) }, lane: x, place: r, intensity: heat(pool, g) };
        }, `move:${x}`, 10000);
      }
    }

    // the leader going clear, step by step
    if (k >= 4 && S[k - 4].f.positions[0] === ldr) {
      const g = gapL(f, ldr, P[1]);
      const gThen = gapL(S[k - 4].f, ldr, S[k - 4].f.positions[1]);
      for (const step of C.gapSteps) {
        const key = `${ldr}:${step}`;
        if (g >= step && gThen >= step && !gapDone.has(key)) {
          gapDone.add(key);
          add(ms, "gap", 4, 1500, (t) => {
            const h = fr(t);
            if (h.finished.length || h.positions[0] !== ldr) return null;
            const d = gapL(h, ldr, h.positions[1]);
            if (d < step - 0.5) return null;
            return { pool: "gap", vars: { a: name(ldr), b: name(h.positions[1]), gap: lengthsWords(d) }, lane: ldr, other: h.positions[1], lengths: d, intensity: heat(keyOf("gap", d), h) };
          });
        }
      }
    }

    // the chaser closing the leader down
    if (k >= 16 && S[k - 16].f.positions[0] === ldr && ms - lastClosing > 7000) {
      const y = P[1];
      const gNow = gapL(f, ldr, y);
      const gThen = gapL(S[k - 16].f, ldr, y);
      if (gThen - gNow >= 1.5 * K && gNow <= 2.5 * K && gNow >= level) {
        lastClosing = ms;
        add(ms, "closing", 5, 1000, (t) => {
          const h = fr(t);
          if (h.finished.length || h.positions[0] !== ldr || h.positions[1] !== y) return null;
          const d = gapL(h, ldr, y);
          if (d < level) return null;
          return { pool: "closing", vars: { a: name(y), b: name(ldr), gap: lengthsWords(d) }, lane: y, other: ldr, lengths: d, intensity: heat("closing", h) };
        });
      }
    }

    // a bunch at the top, once a lap
    if (n >= 3 && ms >= t0 + 5000) {
      const m = Math.min(4, n) - 1;
      const spread = gapL(f, ldr, P[m]);
      const lap = f.leaderLap;
      if (spread <= (n >= 4 ? 1.5 : 1.2) && !bunchLap.has(lap)) {
        bunchLap.add(lap);
        add(ms, "bunch", 3, 1500, (t) => {
          const h = fr(t);
          if (h.finished.length) return null;
          const d = gapL(h, h.positions[0], h.positions[m]);
          if (d > (n >= 4 ? 1.8 : 1.5)) return null;
          const pool = n >= 4 ? "bunch" : "bunch3";
          return { pool, vars: { a: name(h.positions[0]), gap: lengthsWords(d) }, lane: h.positions[0], lengths: d, intensity: heat(pool, h) };
        });
      }
    }

    // a late surge: closing fast on the leader in the last part of the race, or flying through the field
    if (k >= 12 && lead(f) >= lateFrom) {
      const then = S[k - 8];
      for (let x = 0; x < n; x++) {
        if (x === ldr || rank[x] > Math.min(5, n - 1) || ms - lastSurge[x] < 1000) continue;
        const closed = gapL(then.f, then.f.positions[0], x) - gapL(f, ldr, x);
        const climbed = S[k - 12].rank[x] - rank[x];
        if (!((closed >= 1.2 * K && gapL(f, ldr, x) <= 5 * K) || (climbed >= 2 && rank[x] <= 3))) continue;
        lastSurge[x] = ms;
        // in the straight it's the peak; a big field gets "through the field" when it's climbing past them
        const field = n >= 4 && climbed >= 2;
        add(ms, "surge", 7, 800, (t) => {
          const g = fr(t);
          if (g.finished.length) return null;
          const r = rankOf(g, x);
          const pool = lead(g) >= C.homeAt ? "surge.home" : field && r >= 1 ? "surge.field" : "surge";
          return { pool, vars: { a: name(x), place: ordWord(r) }, lane: x, place: r, intensity: heat(pool, g) };
        }, `surge:${x}`, 6000);
      }
    }
  }

  // a contender running out of steam late: within a length of the lead two seconds ago, now dropping away
  for (let k = 8; k < S.length; k++) {
    const { ms, f, rank } = S[k];
    if (lead(f) < lateFrom) continue;
    const then = S[k - 8];
    const ldr = f.positions[0];
    for (let x = 0; x < n; x++) {
      if (x === ldr || rank[x] > 2 || then.rank[x] > 1 || ms - lastFade[x] < 4000) continue;
      if (gapL(then.f, then.f.positions[0], x) > 1 || gapL(f, ldr, x) - gapL(then.f, then.f.positions[0], x) < 1.5) continue;
      lastFade[x] = ms;
      add(ms, "fade", 6, 800, (t) => {
        const g = fr(t);
        if (g.finished.length || g.positions[0] === x) return null;
        return { pool: "fade", vars: { a: name(x), b: name(g.positions[0]) }, lane: x, other: g.positions[0], intensity: heat("fade", g) };
      }, `fade:${x}`, 8000);
    }
  }

  /* ── the laps, the final turn, the straight, the run to the line ── */
  for (let k = 1; k < laps; k++) {
    const at = first((f) => lead(f) >= k / laps);
    const bell = k === laps - 1;
    add(at, bell ? "bell" : "lap", bell ? 8 : 6, 1500, (t) =>
      topTwo(t, bell ? "bell" : "lap", { lap: numWord(k + 1), laps: numWord(laps), done: numWord(k), togo: numWord(laps - k) }),
    );
  }
  add(first((f) => lead(f) >= C.turnAt), "turn", 6, 1000, (t) => topTwo(t, "turn"));
  add(first((f) => lead(f) >= C.homeAt), "straight", 6, 900, (t) => {
    const d = topTwo(t, "straight");
    // the third, when it's in with a shout: the straight's lines naming {c} may be dealt
    if (d && d.pool === "straight" && n >= 3) {
      const f = fr(t);
      const c = f.positions[2];
      if (gapL(f, f.positions[0], c) <= C.threeLengths) return { ...d, vars: { ...d.vars, c: name(c) } };
    }
    return d;
  });
  // the last strides: who is in front, and whether the second is coming
  add(wc - 3600, "nearLine", 5, 2400, (t) => {
    const d = topTwo(t, "nearLine");
    if (!d || d.pool !== "nearLine") return d;
    const before = fr(t - 1000);
    const a = d.lane!;
    const b = d.other!;
    const left = d.lengths ?? 0;
    // coming fast, and near enough to matter ("Here comes {b}!" eight lengths back fools nobody)
    return left <= 4 * K && gapL(before, a, b) - left >= 0.3 * K ? { ...d, pool: "nearLine.closing", intensity: heat(keyOf("nearLine.closing", d.lengths ?? 0), fr(t)) } : d;
  });

  /* ── the line: only now is the result read ── */
  const atLine = raceFrame(script, wc);
  const w = atLine.finished[0];
  // the runner-up is the official second (the script's finishing order), never whoever is second
  // on the line: now and then that one is caught after the line and finishes third
  const second = script.order.find((l) => l !== w) ?? atLine.positions[1];
  // when the result may be said: a v4 photo freezes on the line and the judge calls it later
  // (molandak/photo.ts), and nobody names the winner before the print does
  const photoPlan = script.photo === true ? photoPlanOf(script, w) : null;
  // a v4 photo is worded from the number its print stamps (photoPlan.behind), a nose or a short head
  const printed = photoPlan && photoPlan.lanes[1] === second ? photoPlan.behind[1] : undefined;
  const margin = printed ?? Math.max(0, (1 - atLine.progress[second]) * L);
  const photo = script.photo === true || margin < C.photoLengths;
  const resultVars: Record<string, string> = { a: name(w), b: name(second), gap: script.photo === true ? photoLengthsWords(margin) : lengthsWords(margin) };
  const result = { lane: w, other: second, lengths: margin, place: 0 };
  // a photo line never knows the winner: the two in it are named in lane order
  const photoVars = { x: name(Math.min(w, second)), y: name(Math.max(w, second)) };
  // the story of the winner's race, from the race so far: from the back half at the bell, or in
  // front all the way (from the break to the line), an outsider, the favourite
  const bellAt = laps >= 2 ? first((f) => lead(f) >= (laps - 1) / laps) : Infinity;
  const atBell = Number.isFinite(bellAt) ? rankOf(raceFrame(script, bellAt), w) : -1;
  const fromBack = n >= 4 && atBell >= Math.ceil(n / 2);
  const wire = S.length > 6 && S.slice(6).every((s) => s.f.positions[0] === w);
  const favLine = w === fav && rng(fnv("line", seed))() < C.favLineShare;
  const linePool = fromBack ? "line.fromBack" : outsider(w) ? "line.outsider" : wire ? "line.wire" : favLine ? "line.fav" : margin >= 5 ? "line.wide" : "line";
  const lineVars = fromBack ? { ...resultVars, from: ordWord(atBell) } : resultVars;
  // the result may run a little past the show's tail (COMMENTARY.resultTailMs) rather than be dropped
  const limit = end + Math.max(COMMENTARY.tailMs, COMMENTARY.resultTailMs) * pace;
  const gap = COMMENTARY.gapMs * pace;
  const callAt = photoPlan ? Math.ceil(Math.max(wc, photoPlan.resolve)) : wc + C.photoResultMs * pace;
  let resultAt = wc;
  if (photo) {
    // "it's a photo!" on the line, then the result once it's called: the longest photo line that
    // ends near the call and still leaves room for an average result (else the shortest)
    const results = lengthsOf(RACE_LINES, "result", resultVars);
    const photos = lengthsOf(RACE_LINES, "photo", photoVars);
    // (the result must also start while the show is still on)
    const ok = (len: number, res: number) => Math.max(callAt, wc + len * pace + gap) <= end && Math.max(callAt, wc + len * pace + gap) + res * pace <= limit;
    const fitsWith = (res: number) =>
      photos.find((len) => wc + len * pace + gap <= callAt + C.photoSlackMs * pace && ok(len, res)) ?? (ok(photos[photos.length - 1], res) ? photos[photos.length - 1] : undefined);
    const photoLen = fitsWith(results[Math.floor(results.length / 2)]) ?? fitsWith(results[results.length - 1]);
    if (photoLen !== undefined) {
      resultAt = Math.max(callAt, wc + photoLen * pace + gap);
      slots.push({ at: wc, kind: "photo", priority: 10, maxMs: photoLen, write: (t) => ({ pool: "photo", vars: photoVars, ...result, intensity: heat("photo", fr(t)) }) });
      add(resultAt, "result", 10, 1500, (t) => ({ pool: "result", vars: resultVars, ...result, intensity: heat("result", fr(t)) }));
    } else {
      // no room for two lines (a short tail, a fast reduced-motion show): one that says both, once
      // it may be said
      resultAt = photoPlan ? callAt : wc;
      add(resultAt, "result", 10, 600, (t) => ({ pool: "photoQuick", vars: resultVars, ...result, intensity: heat("photoQuick", fr(t)) }));
    }
  } else add(wc, "line", 10, 0, (t) => ({ pool: linePool, vars: lineVars, ...result, intensity: heat(linePool, fr(t)) }));
  // the placings: the official order (the script's), said once they have crossed
  if (n >= 3) {
    add(crossAt(3), "placings", 8, 5000, (t) => {
      const f = fr(t);
      if (f.finished.length < 3) return null;
      return { pool: "placings", vars: { b: name(f.finished[1]), c: name(f.finished[2]) }, lane: f.finished[1], other: f.finished[2], place: 1, intensity: heat("placings", f) };
    }, undefined, undefined, COMMENTARY.rhythm.afterLine);
  } else add(crossAt(2), "placings", 7, 2000, (t) => (fr(t).finished.length < 2 ? null : { pool: "placings.two", vars: { b: name(second) }, lane: second, place: 1, intensity: heat("placings.two", fr(t)) }), undefined, undefined, COMMENTARY.rhythm.afterLine);

  /* ── the two-person booth: the analyst now and then in the running, never from the final turn ── */
  const turnAt = first((f) => lead(f) >= C.turnAt);
  const before = (f: RaceFrame) => !f.finished.length && lead(f) < C.turnAt;
  /*
   * Callbacks: something this booth said earlier in the race, once each, and only while it's true:
   * the early leader that isn't in front any more, the runner that came from the back and still has its place.
   */
  const callback = (at: number, said: readonly Call[]): Draft | null => {
    const f = fr(at);
    const g = fr(Math.min(at + READ_HOLD_MS * pace, wc));
    const old = said.filter((c) => c.at + COMMENTARY.rhythm.callbackAfterMs * 0.6 * pace <= at && c.lane !== undefined);
    const early = old.find((c) => c.kind === "early" && c.pool === "early");
    if (early && !said.some((c) => c.pool === "colour.back.led") && rankOf(f, early.lane!) > 0 && rankOf(g, early.lane!) > 0) {
      return { pool: "colour.back.led", vars: { a: name(early.lane!), b: name(f.positions[0]) }, lane: early.lane, intensity: heat("colour.back.led", f) };
    }
    const moved = old.filter((c) => c.kind === "move").pop();
    const front = (x: number, h: RaceFrame) => rankOf(h, x) < Math.ceil(n / 2);
    if (moved && !said.some((c) => c.pool === "colour.back.move") && front(moved.lane!, f) && front(moved.lane!, g)) {
      return { pool: "colour.back.move", vars: { a: name(moved.lane!), b: name(f.positions[0]) }, lane: moved.lane, intensity: heat("colour.back.move", f) };
    }
    return null;
  };
  const backRand = rng(fnv("back", seed));
  const react = (c: Call, at: number, said: readonly Call[]): Woven | null => {
    const remember = backRand() < COMMENTARY.rhythm.callbackShare;
    const f = fr(at);
    if (!before(f)) return null;
    // the running order or a new lap is when people remember things: now and then the analyst goes back to one
    if (remember && /^(order|lap)/.test(c.pool ?? "")) {
      const back = callback(at, said);
      if (back) return { line: back };
    }
    const pool = REACT[c.pool ?? ""];
    if (!pool || c.lane === undefined) return null;
    // a line about the leader only while it still leads
    if ((pool === "colour.gap" || pool === "colour.early") && f.positions[0] !== c.lane) return null;
    const b = c.other ?? f.positions[c.lane === f.positions[0] ? 1 : 0];
    const gasp: Draft | undefined = GASP.has(c.pool ?? "") ? { pool: "colour.gasp", vars: {}, intensity: heat("colour.gasp", f) } : undefined;
    return { line: { pool, vars: { a: name(c.lane), b: name(b) }, lane: c.lane, intensity: heat(pool, f) }, gasp };
  };
  const lull = (at: number, _prev: Call, said: readonly Call[]): Woven | null => {
    const r0 = backRand();
    const f = fr(at);
    if (!before(f) || at < t0 + 5000) return null;
    const back = r0 < COMMENTARY.rhythm.callbackShare ? callback(at, said) : null;
    if (back) return { line: back };
    const a = f.positions[0];
    const b = f.positions[1];
    const vars = { a: name(a), b: name(b) };
    // the read must still be true when it's said, a couple of seconds on
    const g = fr(Math.min(at + READ_HOLD_MS * pace, wc));
    const clear = gapL(f, a, b) >= READ_CLEAR && g.positions[0] === a && gapL(g, a, g.positions[1]) >= READ_CLEAR && before(g);
    const level = gapL(f, a, b) < READ_CLEAR && gapL(g, g.positions[0], g.positions[1]) < READ_CLEAR && before(g);
    const read: Draft | null = clear ? { pool: "colour.read", vars, lane: a, intensity: heat("colour.read", f) } : level ? { pool: "colour.read.level", vars, intensity: heat("colour.read.level", f) } : null;
    return { pair: read ? [{ pool: "throw", vars: {}, intensity: heat("throw", f) }, read] : undefined, line: { pool: "colour.lull", vars, intensity: heat("colour.lull", f) } };
  };
  // a thought the race lands on, and what the analyst says about that
  const cut = (next: Call, at: number): Draft | null => {
    const f = fr(at);
    if (!CUTS_OFF.has(next.pool ?? "") || !before(f) || at < t0 + 4000) return null;
    return { pool: "colour.cut", vars: { a: name(f.positions[0]), b: name(f.positions[1]) }, intensity: heat("colour.cut", f) };
  };
  const resume = (c: Call, at: number): Draft | null => {
    const f = fr(at);
    return before(f) && c.lane !== undefined ? { pool: "colour.resume", vars: { a: name(c.lane) }, intensity: heat("colour.resume", f) } : null;
  };
  const calls = twoHanded(schedule(slots, RACE_LINES, seed, end, pace, RACE_TIERS, crewVars("race"), opts.slot), {
    booth: "race",
    pools: RACE_LINES,
    tiers: RACE_TIERS,
    seed,
    end,
    pace,
    round: opts.slot,
    quiet: Number.isFinite(turnAt) ? [[turnAt - COMMENTARY.booth.clearMs * pace, Infinity]] : [],
    react,
    lull,
    cut,
    resume,
  });

  /* ── the viewer's pick: a few mentions in the quiet moments, and how it finished ── */
  const pick = opts.pick ?? -1;
  if (!Number.isInteger(pick) || pick < 0 || pick >= n) return calls;
  const p = name(pick);
  // the closing line's subject: the best finisher among everything the viewer backs (the order is
  // read here, but only said once that runner has crossed, after the result)
  const backed = [...new Set([pick, ...(opts.picks ?? [])])].filter((x) => Number.isInteger(x) && x >= 0 && x < n);
  const best = backed.reduce((a, b) => (script.order.indexOf(b) < script.order.indexOf(a) ? b : a), pick);
  const picked = weavePick(
    calls,
    RACE_LINES,
    seed,
    end,
    pace,
    PICK_AFTER,
    (t) => {
      if (t >= wc - 2500) return null;
      const f = fr(t);
      const r = rankOf(f, pick);
      const g = gapL(f, f.positions[0], pick);
      if (r === 0) return { pool: "pick.lead", vars: { p }, lane: pick, place: 0, intensity: heat("pick.lead", f) };
      const vars = { p, pp: ordWord(r), gap: lengthsWords(g) };
      const pool = r <= 2 && g < 3 ? "pick.near" : r >= Math.ceil(n * 0.66) ? "pick.back" : "pick.mid";
      return { pool, vars, lane: pick, place: r, lengths: g, intensity: heat(pool, f) };
    },
    {
      // after the result (in a photo, "your pick has won" mustn't call it first), about the best
      // placed of the viewer's selections
      from: Math.max(first((f) => f.finished.includes(best)), resultAt + 1),
      write: (t) => {
        const f = fr(t);
        const r = f.finished.indexOf(best);
        if (r < 0) return null;
        const pool = r === 0 ? "pick.won" : r <= 2 ? "pick.placed" : "pick.lost";
        return { pool, vars: { p: name(best), pp: ordWord(r) }, lane: best, place: r, intensity: heat(pool, f) };
      },
    },
    RACE_TIERS,
  );
  return stamp(picked, "race");
}
