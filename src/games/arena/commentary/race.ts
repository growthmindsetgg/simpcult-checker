/**
 * The Derby race call: who leads, who is coming from the back, the gaps, the overtakes, the laps,
 * the late surges, the photo and the result with its true margin. Everything is read off the
 * show's own clock (timeline.raceFrame) at the moment a line is said, so a line is always true on
 * air and never knows the future: the finishing order, the race's shape and the photo flag are
 * only read once the winner has hit the line.
 */
import type { Lineup, RaceScript } from "../engine";
import { RACE, raceFrame, showDuration, type RaceFrame } from "../ui/timeline";
import { photoPlanOf } from "../ui/three/molandak/photo";
import { COMMENTARY } from "./config";
import { lengthsOf, numWord, ordWord, schedule, seedOf, weavePick, type Call, type CallKind, type CommentaryOpts, type Draft, type Slot } from "./core";
import { lengthsWords, photoLengthsWords } from "./lengths";
import { RACE_LINES } from "./raceLines";

const STEP = 250;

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

  const level = C.levelLengths;
  const slots: Slot[] = [];
  const add = (at: number, kind: CallKind, priority: number, defer: number, write: (t: number) => Draft | null, key?: string, keyGap?: number) => {
    if (Number.isFinite(at)) slots.push({ at, kind, priority, defer, write, key, keyGap });
  };
  /** the pool for a gap between the top two: ".level" when locked together, ".wide" when well clear */
  const shade = (pool: string, g: number) => (g < level && RACE_LINES[`${pool}.level`] ? `${pool}.level` : g >= C.wideLengths && RACE_LINES[`${pool}.wide`] ? `${pool}.wide` : pool);
  /** a draft about the top two at t (level → the ".level" pool, well clear → ".wide") */
  const topTwo = (t: number, pool: string, extra: Record<string, string> = {}): Draft | null => {
    const f = fr(t);
    if (f.finished.length) return null;
    const a = f.positions[0];
    const b = f.positions[1];
    const g = gapL(f, a, b);
    return { pool: shade(pool, g), vars: { a: name(a), b: name(b), gap: lengthsWords(g), ...extra }, lane: a, other: b, lengths: g };
  };

  /* ── the off and the early pace ── */
  add(Math.max(0, t0 - 200), "off", 9, 300, () => (n === 2 ? { pool: "off2", vars: { a: name(0), b: name(1), trip } } : { pool: "off", vars: { n: numWord(n), trip } }));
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
      return { pool: shade(pool, g), vars, lane: a, other: b, lengths: g };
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
        add(ms, "lead", late ? 8 : 7, late ? 900 : 2000, (t) => {
          const g = fr(t);
          if (g.finished.length || g.positions[0] !== x) return null;
          const second = g.positions[1];
          const d = gapL(g, x, second);
          if (d < level) return { pool: "duel", kind: "duel", vars: { a: name(x), b: name(second) }, lane: x, other: second, lengths: d };
          return { pool: late ? "lead.late" : "lead", vars: { a: name(x), b: name(prev), gap: lengthsWords(gapL(g, x, prev)) }, lane: x, other: prev, lengths: gapL(g, x, prev) };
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
        if (y < 0) continue;
        lastPass[x] = ms;
        add(ms, "pass", 5, 1000, (t) => {
          const g = fr(t);
          if (g.finished.length || g.positions[q] !== x || rankOf(g, y) <= q) return null;
          return { pool: "pass", vars: { a: name(x), b: name(y), place: ordWord(q) }, lane: x, other: y, place: q };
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
          return { pool: fromLast ? "move.last" : "move", vars: { a: name(x), place: ordWord(r) }, lane: x, place: r };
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
            return { pool: "gap", vars: { a: name(ldr), b: name(h.positions[1]), gap: lengthsWords(d) }, lane: ldr, other: h.positions[1], lengths: d };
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
          return { pool: "closing", vars: { a: name(y), b: name(ldr), gap: lengthsWords(d) }, lane: y, other: ldr, lengths: d };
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
          return { pool: n >= 4 ? "bunch" : "bunch3", vars: { a: name(h.positions[0]), gap: lengthsWords(d) }, lane: h.positions[0], lengths: d };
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
        add(ms, "surge", 7, 800, (t) => (fr(t).finished.length ? null : { pool: "surge", vars: { a: name(x) }, lane: x }), `surge:${x}`, 6000);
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
        return { pool: "fade", vars: { a: name(x), b: name(g.positions[0]) }, lane: x, other: g.positions[0] };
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
  add(first((f) => lead(f) >= C.homeAt), "straight", 6, 900, (t) => topTwo(t, "straight"));
  // the last strides: who is in front, and whether the second is coming
  add(wc - 3600, "nearLine", 5, 2400, (t) => {
    const d = topTwo(t, "nearLine");
    if (!d || d.pool !== "nearLine") return d;
    const before = fr(t - 1000);
    const a = d.lane!;
    const b = d.other!;
    return gapL(before, a, b) - (d.lengths ?? 0) >= 0.3 * K ? { ...d, pool: "nearLine.closing" } : d;
  });

  /* ── the line: only now is the result read ── */
  const atLine = raceFrame(script, wc);
  const w = atLine.finished[0];
  const second = atLine.positions[1];
  // when the result may be said: a v4 photo freezes on the line and the judge calls it later
  // (molandak/photo.ts), and nobody names the winner before the print does
  const photoPlan = script.photo === true ? photoPlanOf(script, w) : null;
  // a v4 photo is worded from the number its print stamps (photoPlan.behind), a nose or a short head
  const printed = photoPlan && photoPlan.lanes[1] === second ? photoPlan.behind[1] : undefined;
  const margin = printed ?? Math.max(0, (1 - atLine.progress[second]) * L);
  const photo = script.photo === true || margin < C.photoLengths;
  const resultVars = { a: name(w), b: name(second), gap: script.photo === true ? photoLengthsWords(margin) : lengthsWords(margin) };
  const result = { lane: w, other: second, lengths: margin, place: 0 };
  // the result may run a little past the show's tail (COMMENTARY.resultTailMs) rather than be dropped
  const limit = end + Math.max(COMMENTARY.tailMs, COMMENTARY.resultTailMs) * pace;
  const gap = COMMENTARY.gapMs * pace;
  const callAt = photoPlan ? Math.ceil(Math.max(wc, photoPlan.resolve)) : wc + C.photoResultMs * pace;
  let resultAt = wc;
  if (photo) {
    // "it's a photo!" on the line, then the result once it's called: the longest photo line that
    // ends near the call and still leaves room for an average result (else the shortest)
    const results = lengthsOf(RACE_LINES, "result", resultVars);
    const photos = lengthsOf(RACE_LINES, "photo", resultVars);
    // (the result must also start while the show is still on)
    const ok = (len: number, res: number) => Math.max(callAt, wc + len * pace + gap) <= end && Math.max(callAt, wc + len * pace + gap) + res * pace <= limit;
    const fitsWith = (res: number) =>
      photos.find((len) => wc + len * pace + gap <= callAt + C.photoSlackMs * pace && ok(len, res)) ?? (ok(photos[photos.length - 1], res) ? photos[photos.length - 1] : undefined);
    const photoLen = fitsWith(results[Math.floor(results.length / 2)]) ?? fitsWith(results[results.length - 1]);
    if (photoLen !== undefined) {
      resultAt = Math.max(callAt, wc + photoLen * pace + gap);
      slots.push({ at: wc, kind: "photo", priority: 10, maxMs: photoLen, write: () => ({ pool: "photo", vars: resultVars, ...result }) });
      add(resultAt, "result", 10, 1500, () => ({ pool: "result", vars: resultVars, ...result }));
    } else {
      // no room for two lines (a short tail, a fast reduced-motion show): one that says both, once
      // it may be said
      resultAt = photoPlan ? callAt : wc;
      add(resultAt, "result", 10, 600, () => ({ pool: "photoQuick", vars: resultVars, ...result }));
    }
  } else add(wc, "line", 10, 0, () => ({ pool: margin >= 5 ? "line.wide" : "line", vars: resultVars, ...result }));
  if (n >= 3) {
    add(crossAt(3), "placings", 8, 5000, (t) => {
      const f = fr(t);
      if (f.finished.length < 3) return null;
      return { pool: "placings", vars: { b: name(f.finished[1]), c: name(f.finished[2]) }, lane: f.finished[1], other: f.finished[2], place: 1 };
    });
  } else add(crossAt(2), "placings", 7, 2000, (t) => (fr(t).finished.length < 2 ? null : { pool: "placings.two", vars: { b: name(second) }, lane: second, place: 1 }));

  const calls = schedule(slots, RACE_LINES, seed, end, pace);

  /* ── the viewer's pick: a few mentions in the quiet moments, and how it finished ── */
  const pick = opts.pick ?? -1;
  if (!Number.isInteger(pick) || pick < 0 || pick >= n) return calls;
  const p = name(pick);
  // the closing line's subject: the best finisher among everything the viewer backs (the order is
  // read here, but only said once that runner has crossed, after the result)
  const backed = [...new Set([pick, ...(opts.picks ?? [])])].filter((x) => Number.isInteger(x) && x >= 0 && x < n);
  const best = backed.reduce((a, b) => (script.order.indexOf(b) < script.order.indexOf(a) ? b : a), pick);
  return weavePick(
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
      if (r === 0) return { pool: "pick.lead", vars: { p }, lane: pick, place: 0 };
      const vars = { p, pp: ordWord(r), gap: lengthsWords(g) };
      if (r <= 2 && g < 3) return { pool: "pick.near", vars, lane: pick, place: r, lengths: g };
      return { pool: r >= Math.ceil(n * 0.66) ? "pick.back" : "pick.mid", vars, lane: pick, place: r, lengths: g };
    },
    {
      // after the result: in a photo, "your pick has won" mustn't call it first
      // after the result (in a photo, "your pick has won" mustn't call it first), about the best
      // placed of the viewer's selections
      from: Math.max(first((f) => f.finished.includes(best)), resultAt + 1),
      write: (t) => {
        const r = fr(t).finished.indexOf(best);
        if (r < 0) return null;
        return { pool: r === 0 ? "pick.won" : r <= 2 ? "pick.placed" : "pick.lost", vars: { p: name(best), pp: ordWord(r) }, lane: best, place: r };
      },
    },
  );
}
