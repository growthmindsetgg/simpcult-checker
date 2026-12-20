/**
 * The Chog Fight call: the corners at the walk-out, the bells, big shots and combinations, slips,
 * whiffs and clinches, who is taking control, the knockdowns and the count, each round's one-line
 * summary, the knockout, the winner, the replay and the verdict. Read off timeline.fightPlan, and
 * only up to the moment each line is said (HP and stats after the blows that have LANDED by then),
 * so a line is true on air and never gives the ending away: the fight's story, its final HP and
 * its blow list are never read, and nobody is called the winner before the knockout blow.
 */
import type { FightScript, FightScriptV1, Lineup } from "../engine";
import { fightPlan, type FighterStats, type TimedEvent } from "../ui/timeline";
import { COMMENTARY } from "./config";
import { numWord, rng, schedule, seedOf, weavePick, fnv, type Call, type CallKind, type CommentaryOpts, type Draft, type Slot } from "./core";
import { FIGHT_LINES, KIND_WORD, SHOTS } from "./fightLines";

/** after these lines, the viewer's pick may get a mention */
const PICK_AFTER: ReadonlySet<CallKind> = new Set(["roundEnd", "control", "big", "combo", "stats", "up", "tenSecs"]);
/** a clinch this long draws boos (three/crowd/mood.ts's BOO_MS) */
const BOO_MS = 2200;
/** the referee's count over a knockout: "one" 300 ms into the outro, a number every 330 ms (conductor.ts) */
const KO_COUNT = { firstMs: 300, stepMs: 330 } as const;

export function fightCalls(src: FightScript | FightScriptV1, lineup: Lineup, opts: CommentaryOpts = {}): Call[] {
  const F = COMMENTARY.fight;
  const p = fightPlan(src);
  const ev = p.events;
  const pace = Math.max(0.25, opts.pace ?? 1);
  const seed = seedOf(p.script);
  const name = (i: number) => lineup.entrants[i]?.name ?? (i === 0 ? "Red" : "Blue");
  const R = p.roundStart.length;
  const last = R - 1;
  const slots: Slot[] = [];
  const add = (at: number, kind: CallKind, priority: number, defer: number, write: (t: number) => Draft | null, extra: Partial<Slot> = {}) => {
    if (Number.isFinite(at)) slots.push({ at, kind, priority, defer, write, ...extra });
  };
  // a blow's phrase, dealt per show so the same hook isn't "a heavy hook" every time
  const shotRand = rng(fnv("shots", seed));
  const shotOf = (e: TimedEvent) => (e.k === "strike" ? SHOTS[e.kind][Math.floor(shotRand() * SHOTS[e.kind].length)] : "a big shot");
  /** stats after every blow that has landed by `ms` */
  const statsAt = (ms: number): [FighterStats, FighterStats] => {
    let k = -1;
    for (let i = 0; i < ev.length && ev[i].hit <= ms; i++) k = i;
    return k >= 0 ? p.statsAfter[k] : [blank(), blank()];
  };
  const hpAt = (ms: number): [number, number] => {
    let k = -1;
    for (let i = 0; i < ev.length && ev[i].hit <= ms; i++) k = i;
    return k >= 0 ? p.hpAfter[k] : [100, 100];
  };
  /** -1..1: fighter 0 (+) or 1 (−) doing the damage over the last 10 s (timeline.fightFrame's momentum) */
  const momentumAt = (ms: number) => {
    let d0 = 0;
    let d1 = 0;
    for (const x of ev) {
      if (x.hit > ms) break;
      if (x.k !== "strike" || x.out !== "hit" || x.hit < ms - 10_000) continue;
      const w = 1 - (ms - x.hit) / 10_000;
      if (x.by === 0) d0 += x.dmg * w;
      else d1 += x.dmg * w;
    }
    return Math.max(-1, Math.min(1, (d0 - d1) / 24));
  };
  const two = (a: number, extra: Record<string, string> = {}) => ({ a: name(a), b: name(1 - a), ...extra });

  /* ── the walk-out and the bells ── */
  const [m0, m1] = [lineup.entrants[0]?.multiplier ?? 2, lineup.entrants[1]?.multiplier ?? 2];
  add(0, "intro", 8, 400, () => ({ pool: "intro", vars: { red: name(0), blue: name(1) } }));
  if (m0 !== m1) {
    const fav = m0 < m1 ? 0 : 1;
    add(2500, "intro", 4, 1500, (t) => (t + 2000 < p.roundStart[0] ? { pool: "intro.fav", vars: { fav: name(fav), dog: name(1 - fav) }, lane: fav } : null));
  }
  p.roundStart.forEach((t, r) => {
    const pool = r === 0 ? "round.first" : r === last ? "round.last" : "round.mid";
    add(t, "round", 9, 1500, () => ({ pool, vars: { round: numWord(r + 1) }, place: r }));
    if (r < last && p.roundEnd[r] - t >= 15_000) add(p.roundEnd[r] - 10_000, "tenSecs", 3, 1000, () => ({ pool: "tenSecs", vars: { round: numWord(r + 1) } }));
  });

  /* ── each round's summary, at its bell (never after the last: that one ends on the knockout) ── */
  for (let r = 0; r < last; r++) {
    const end = p.roundEnd[r];
    // placed before a knockdown's rising late in the round (8), kept short so both fit before the next bell
    add(end, "roundEnd", 8.5, 1500, () => {
      const s1 = statsAt(end - 1);
      const s0 = r > 0 ? statsAt(p.roundEnd[r - 1] - 1) : [blank(), blank()];
      const dmg = [s1[0].damage - s0[0].damage, s1[1].damage - s0[1].damage];
      const kd = [s1[0].knockdowns - s0[0].knockdowns, s1[1].knockdowns - s0[1].knockdowns];
      const land = [s1[0].landed - s0[0].landed, s1[1].landed - s0[1].landed];
      const top = kd[0] !== kd[1] ? (kd[0] > kd[1] ? 0 : 1) : dmg[0] >= dmg[1] ? 0 : 1;
      const diff = Math.abs(dmg[0] - dmg[1]);
      const pool = kd[top] > kd[1 - top] ? "roundEnd.kd" : diff >= 15 ? "roundEnd.big" : diff >= 5 ? "roundEnd.edge" : "roundEnd.even";
      return { pool, vars: two(top, { round: numWord(r + 1), la: String(land[top]), lb: String(land[1 - top]) }), lane: top, place: r };
    }, { maxMs: 3200 });
  }

  /* ── the action ── */
  const hurtDone = new Set<string>();
  let lastControl = { by: -2, at: -1e9 };
  for (let i = 0; i < ev.length; i++) {
    const e = ev[i];
    if (e.k === "strike") {
      const a = e.by;
      const b = 1 - a;
      if (e.out === "hit") {
        if (e.ko) {
          // short enough that the count of ten (the winner's line) is never squeezed out
          const shot = shotOf(e);
          const room = p.koStart + KO_COUNT.firstMs + 9 * KO_COUNT.stepMs - e.hit - COMMENTARY.gapMs * pace;
          // (a faster, reduced-motion show still gets one: the winner's line then follows it)
          add(e.hit, "ko", 10, 0, () => ({ pool: "ko", vars: two(a, { shot }), lane: a, other: b }), { maxMs: Math.max(room / pace, 1500) });
          continue;
        }
        if (e.down) {
          const shot = shotOf(e);
          add(e.hit, "down", 9, 400, () => ({ pool: "down", vars: two(a, { shot }), lane: a, other: b }));
        } else {
          // the end of a flurry: count its landed blows
          let landed = 0;
          let big = false;
          if (e.combo !== undefined) {
            for (let j = i; j >= 0; j--) {
              const x = ev[j];
              if (x.k !== "strike" || x.by !== a || x.combo === undefined) break;
              if (x.out === "hit") {
                landed++;
                big ||= x.dmg >= F.bigDmg;
              }
              if (x.combo === 0) break;
            }
          }
          const nx = ev[i + 1];
          const more = nx && nx.k === "strike" && nx.by === a && (nx.combo ?? 0) > (e.combo ?? 0);
          if (landed >= 2 && !more) add(e.hit, "combo", big || landed >= 3 ? 6 : 5, 700, () => ({ pool: "combo", vars: two(a, { n: numWord(landed) }), lane: a, other: b }));
          else if (!more && e.dmg >= F.bigDmg) {
            const shot = shotOf(e);
            add(e.hit, "big", 6, 700, () => ({ pool: "big", vars: two(a, { shot }), lane: a, other: b }));
          } else if (e.dmg >= F.landDmg) {
            const shot = shotOf(e);
            add(e.hit, "land", 3, 600, () => ({ pool: "land", vars: two(a, { shot, kind: KIND_WORD[e.kind] }), lane: a, other: b }));
          }
        }
        // hurt: HP below a mark for the first time (a knockdown has its own call)
        const hp = p.hpAfter[i][b];
        for (const mark of F.hurtAt) {
          const key = `${b}:${mark}`;
          if (hp < mark && !hurtDone.has(key)) {
            hurtDone.add(key);
            if (!e.down) add(e.hit + 250, "hurt", 6, 1500, () => ({ pool: "hurt", vars: two(b), lane: b, other: a }));
          }
        }
        // someone taking control
        const m = momentumAt(e.hit);
        const by = m >= F.controlAt ? 0 : m <= -F.controlAt ? 1 : -1;
        if (by >= 0 && (by !== lastControl.by || e.hit - lastControl.at > 15_000)) {
          lastControl = { by, at: e.hit };
          add(e.hit + 400, "control", 4, 1500, (t) => {
            const mt = momentumAt(t);
            if ((by === 0 ? mt : -mt) < F.controlAt - 0.1) return null;
            return { pool: "control", vars: two(by), lane: by, other: 1 - by };
          });
        }
      } else if (e.out === "dodge") {
        add(e.hit, "slip", 1, 500, () => ({ pool: "slip", vars: two(b, { kind: KIND_WORD[e.kind] }), lane: b, other: a }));
      } else if (e.out === "miss" && e.kind !== "jab") {
        add(e.hit, "whiff", 1, 500, () => ({ pool: "whiff", vars: two(a, { kind: KIND_WORD[e.kind] }), lane: a, other: b }));
      } else if (e.out === "block" && (e.kind === "kick" || e.kind === "slam")) {
        add(e.hit, "block", 0, 500, () => ({ pool: "block", vars: two(b, { kind: KIND_WORD[e.kind] }), lane: b, other: a }));
      }
    } else if (e.k === "down") {
      add(e.end - 700, "up", 8, 900, () => ({ pool: "up", vars: two(e.by, { count: numWord(e.count) }), lane: e.by }));
    } else if (e.k === "clinch") {
      add(e.start + 250, "clinch", 2, 800, () => ({ pool: "clinch", vars: two(e.by), lane: e.by }));
      if (e.d >= BOO_MS) add(e.start + 1100, "clinch", 2, 900, () => ({ pool: "clinch.long", vars: {} }));
    } else if (e.k === "taunt") {
      add(e.start, "taunt", 3, 600, () => ({ pool: "taunt", vars: two(e.by), lane: e.by }));
    } else if (e.k === "circle" && e.d >= 1100) {
      add(e.start + 150, "feel", 1, 1800, (t) => {
        // whoever has thrown more takes the centre
        const s = statsAt(t);
        const a = s[0].thrown === s[1].thrown ? (i % 2) : s[0].thrown > s[1].thrown ? 0 : 1;
        return { pool: "feel", vars: two(a), lane: a };
      });
    }
  }
  // the numbers, now and then
  for (let r = 0; r < R; r++) {
    for (let t = p.roundStart[r] + 8000; t < p.roundEnd[r] - 4000; t += 2500) {
      add(t, "stats", 2, 0, (at) => {
        const s = statsAt(at);
        if (s[0].landed + s[1].landed < 4 || at >= p.koHit) return null;
        const a = s[0].landed >= s[1].landed ? 0 : 1;
        return { pool: "stats", vars: two(a, { la: String(s[a].landed), lb: String(s[1 - a].landed) }), lane: a };
      });
    }
  }

  /* ── the knockout: the count, the winner, the replay, the verdict ── */
  const koEv = ev.find((e) => e.k === "strike" && e.ko);
  if (koEv && koEv.k === "strike") {
    const w = koEv.by;
    const l = 1 - w;
    const tenAt = p.koStart + KO_COUNT.firstMs + 9 * KO_COUNT.stepMs;
    add(tenAt, "winner", 10, 1500, () => ({ pool: "winner", vars: two(w, { round: numWord(koEv.round + 1) }), lane: w, other: l, place: 0 }));
    const shot = shotOf(koEv);
    add(p.koStart + 3600, "replay", 5, 2500, () => ({ pool: "replay", vars: two(w, { shot }), lane: w }));
    add(
      p.koStart + 6400,
      "verdict",
      7,
      2000,
      () => {
        const s = p.statsAfter[ev.length - 1];
        const downs = [s[0].knockdowns, s[1].knockdowns];
        const pool =
          downs[l] > 0 && downs[w] > 1 ? "verdict.war" : downs[l] > 0 ? "verdict.comeback" : s[w].landed >= 1.6 * Math.max(1, s[l].landed) ? "verdict.dominant" : "verdict";
        return { pool, vars: two(w, { la: String(s[w].landed), lb: String(s[l].landed) }), lane: w, other: l };
      },
      { maxMs: 3400 },
    );
  }

  const calls = schedule(slots, FIGHT_LINES, seed, p.total, pace);

  /* ── the viewer's pick: how it's going, in the quiet moments, and how it ended ── */
  const pick = opts.pick ?? -1;
  if (pick !== 0 && pick !== 1) return calls;
  return weavePick(
    calls,
    FIGHT_LINES,
    seed,
    p.total,
    pace,
    PICK_AFTER,
    (t) => {
      if (t >= p.koHit - 3000) return null;
      const s = statsAt(t);
      const pl = s[pick].landed;
      const ol = s[1 - pick].landed;
      if (pl + ol < 4) return null;
      const vars = { p: name(pick), b: name(1 - pick), pl: String(pl), ol: String(ol) };
      const hp = hpAt(t);
      const pool = pl >= ol + 3 || hp[pick] > hp[1 - pick] + 15 ? "pick.ahead" : ol >= pl + 3 ? "pick.behind" : "pick.level";
      return { pool, vars, lane: pick };
    },
    koEv && koEv.k === "strike"
      ? {
          from: p.koStart + KO_COUNT.firstMs + 9 * KO_COUNT.stepMs,
          // a win on any of the viewer's selections is a win
          write: () => {
            const won = pick === koEv.by || (opts.picks ?? []).includes(koEv.by);
            return { pool: won ? "pick.won" : "pick.lost", vars: { p: name(won ? koEv.by : pick) }, lane: won ? koEv.by : pick };
          },
        }
      : undefined,
  );
}

const blank = (): FighterStats => ({ thrown: 0, landed: 0, big: 0, blocked: 0, dodged: 0, knockdowns: 0, damage: 0 });
