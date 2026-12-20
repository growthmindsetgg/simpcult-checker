/**
 * Chog Fight v3 (script v5, Chog only): the staging that is not the fighters' poses (those are
 * chog/moves.ts). The referee's pin count and his part in the endings, the decision's ceremony
 * (centre ring, the cards, the suspense, the hand raise), the lights, the spots, the crowd's hush,
 * the camera's shots, the shake and the medal. Everything here is a pure function of the plan and
 * the show clock (ui/timeline.ts fightPlan / fightFrame: FIGHT_V3 sets the outro's parts), so every
 * viewer sees the same show, and it is unit tested.
 *
 * v2 fights and Moncock never come here: chog/world.ts dispatches on `plan.v3`.
 *
 * Never the winner early: before the official end (frame.end: the KO contact, the third slap of a
 * pin, a decision's hand raise) nothing here reads the winner. `shown(f, winner)` is the only gate,
 * and every winner-dependent value goes through it. A decision's cards are read high–low with no
 * corner ("29–28"); which fighter they are for is only said at the raise.
 *
 * Tuning (ms unless noted; outro times are ms from the end of the last round):
 *   SLAP     the referee's count over a pin: kneels in from the cover, the palm on the canvas exactly
 *            at engine PIN_COUNT.firstMs + k × stepMs (k = 0, 1, 2); up `upMs` after each, down over
 *            the last `dropMs` before the next
 *   DECISION centre ring 300–1900 (both step in, the referee between them), the wrists taken 1700–2300,
 *            the suspense from FIGHT_V3.decision.suspenseAt: the lights down to `dim`, two spots
 *            sweeping between the fighters, faster and faster, the hush; the raise: the spot snaps to
 *            the winner in `snapMs`, pyro off the posts, the push-in
 *   PIN      the referee up `upMs` after the third slap, the winner's hand up from `raiseMs`
 *   CUTS     tight on takedowns, low on the flying moves, low over a pin
 */
import { FIGHT, FIGHT_V3, eventIndexAt, type FightFrame, type FightPlan, type TimedEvent } from "../../timeline";
import { PIN_COUNT } from "../../../engine";
import { shotAt, traumaAt, type Shot } from "../fight/director";
import type { CrowdMood } from "../crowd/mood";
import { AWARD, REF, awardAt, blank, clearOf, countBeat, lerpYaw, refereeAt, type Body, type RefPose } from "./ringside";
import { STANCE_X } from "./palette";

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const SLAP = { upMs: 220, dropMs: 150, kneelIn: [60, 380] as const, gap: 0.36 } as const;
export const DECISION = {
  centre: [300, 1900] as const,
  hold: [1700, 2300] as const,
  /** the key light at the deepest of the suspense (× its level) and the house */
  dim: 0.32,
  houseDim: 0.4,
  /** the spot's snap onto the winner at the raise */
  snapMs: 160,
  /** the fighters' spots either side of the referee (stage x) and how far toward the camera */
  x: 0.66,
  z: 0.14,
} as const;
export const PIN_END = { upMs: 650, raiseMs: 1100 } as const;

/* ── the gate ─────────────────────────────────────────────────────────────────────────────────── */

/** the winner once the fight has officially ended (the KO contact, the pin's third slap, the raise), else -1 */
export const shown = (f: FightFrame | null, winner: number): number => (f && f.end ? winner : -1);

/** ms into the outro (from the end of the last round), or -1 before it */
export const outroMs = (plan: FightPlan, f: FightFrame) => (f.phase === "ko" || f.phase === "outro" ? f.koMs : -1);

/* ── the referee's count over a pin ───────────────────────────────────────────────────────────── */

/** the moments (ms into the pin beat) the referee's palm hits the canvas: `count` of them */
export const slapTimes = (count: number): number[] => Array.from({ length: count }, (_, k) => PIN_COUNT.firstMs + k * PIN_COUNT.stepMs);

/**
 * The counting hand's height over a pin, `into` ms into the beat: 0 the palm on the canvas, 1 up
 * high. Exactly 0 at each slap (slapTimes), up between them, and up after the last (a kick-out
 * stops the count; after the third it stays down a moment, then he is up).
 */
export function slapHand(into: number, count: number): number {
  const ts = slapTimes(count);
  if (into <= ts[0] - SLAP.dropMs) return 1;
  for (let k = 0; k < ts.length; k++) {
    const t = ts[k];
    if (into <= t) return clamp01((t - into) / SLAP.dropMs) ** 1.6;
    const next = ts[k + 1];
    if (next === undefined) return count === 3 ? clamp01((into - t - 380) / SLAP.upMs) : clamp01((into - t) / SLAP.upMs);
    if (into < next - SLAP.dropMs) return clamp01((into - t) / SLAP.upMs);
  }
  return 1;
}

/** the pin around show ms (the referee slides in from 400 ms before its cover until 600 ms after it) */
type PinEvent = TimedEvent & { k: "pin" };
function pinAround(plan: FightPlan, ms: number): PinEvent | null {
  const i = eventIndexAt(plan, ms);
  for (let j = Math.max(0, i - 1); j <= i + 1 && j < plan.events.length; j++) {
    const e = plan.events[j];
    if (e && e.k === "pin" && ms >= e.start - 400 && ms < e.end + 600) return e;
  }
  return null;
}

/** ground-and-pound running at ms (the referee in close, watching) */
function groundAt(plan: FightPlan, ms: number): TimedEvent | null {
  const i = eventIndexAt(plan, ms);
  const e = plan.events[i];
  return e && e.k === "ground" && ms < e.end ? e : null;
}

/* ── the referee ──────────────────────────────────────────────────────────────────────────────── */

/** gestures the v3 referee adds (chog/referee.ts apply): on his knees, the counting hand, a wrist of each held */
export type RefExtra = {
  /** 0..1 down on his knees by a pin */
  kneel: number;
  /** 0..1 counting a pin, and the hand's height (0 the palm on the canvas, 1 up) */
  slap: number;
  hand: number;
  /** 0..1 holding a wrist of each fighter (a decision) */
  hold: number;
};

const noExtra = (): RefExtra => ({ kneel: 0, slap: 0, hand: 1, hold: 0 });

/**
 * The referee in a v3 fight at show `ms` (the clock the fighters are drawn at): the v2 referee for
 * everything v2 has (the intro, the breaks, the knockdowns, a KO), plus the pin count, a pin win's
 * hand raise and a decision's ceremony. `bodies`: where the fighters are now.
 */
export function refereeV3(plan: FightPlan, f: FightFrame, ms: number, winner: number, bodies: readonly [Body, Body]): { pose: RefPose; extra: RefExtra } {
  const extra = noExtra();
  const how = plan.end.how;
  if (f.phase === "intro" || f.phase === "break" || f.phase === "ko") return { pose: refereeAt(plan, f, ms, winner, bodies), extra };
  if (f.phase === "outro") return how === "decision" ? decisionRef(plan, f, ms, winner, bodies, extra) : pinWinRef(plan, f.koMs + (plan.koStart - plan.koHit), ms, shown(f, winner), bodies, extra, f);

  // a round: the v2 referee (circling, clinches, knockdown counts), with the KO walk-in only for a KO
  // (a pin's end is its third slap: v2's walk to the loser for a KO count must not start there)
  const kd = how !== "ko" && ms >= plan.koHit;
  const o = refereeAt(plan, f, kd ? plan.koHit - 1 : ms, winner, bodies);
  if (kd) {
    o.gait = 0;
    o.step = ms * 0.0115;
  }
  const g = groundAt(plan, ms);
  const p = pinAround(plan, ms);
  if (how === "pin" && ms >= plan.koHit && p) return pinWinRef(plan, ms - plan.koHit, ms, shown(f, winner), bodies, extra, f, o);
  if (p) {
    // in for the count: from where he is to his knees by the pinned one's shoulders, on the far side
    const who = (1 - p.by) as 0 | 1;
    const b = bodies[who];
    const into = ms - p.start;
    const w = smooth(p.start - 400, p.start + 320, ms) * (1 - smooth(p.end + 50, p.end + 600, ms));
    const spot = clearOf({ x: lerp(b.x, b.hx, 0.7), z: Math.min(b.z, b.hz) - 0.42 }, bodies, SLAP.gap);
    o.x = lerp(o.x, spot.x, w);
    o.z = lerp(o.z, spot.z, w);
    const out = p.count === 3 ? p.hit + PIN_END.upMs : p.hit + 120;
    extra.kneel = smooth(p.start + SLAP.kneelIn[0], p.start + SLAP.kneelIn[1], ms) * (1 - smooth(out, out + 380, ms));
    extra.slap = extra.kneel;
    extra.hand = slapHand(into, p.count);
    o.gait = w > 0 && w < 1 ? Math.max(o.gait, 0.8 * Math.sin(Math.PI * w)) : o.gait * (1 - w);
    // facing the fighters (the camera sees him over them)
    const lx = 0.5 * (b.x + b.hx);
    const lz = 0.5 * (b.z + b.hz);
    o.yaw = lerpYaw(o.yaw, Math.atan2(lx - o.x, lz - o.z), w);
    o.count = 0;
    o.crouch = Math.max(o.crouch, 0.4 * w);
    o.part = o.chop = 0;
  } else if (g) {
    // ground-and-pound: in close behind them, bent to see, ready to step in
    const w = smooth(g.start, g.start + 450, ms) * (1 - smooth(g.end - 200, g.end + 400, ms));
    const mx = 0.5 * (bodies[0].x + bodies[1].x);
    const spot = clearOf({ x: mx, z: Math.min(bodies[0].z, bodies[1].z) - 0.62 }, bodies, REF.gap);
    o.x = lerp(o.x, spot.x, w);
    o.z = lerp(o.z, spot.z, w);
    o.crouch = Math.max(o.crouch, 0.45 * w);
    o.yaw = lerpYaw(o.yaw, Math.atan2(mx - o.x, 0 - o.z), w);
  }
  return { pose: o, extra };
}

/** a pin win: up after the third slap, then the winner's hand (`since`: ms since the third slap) */
function pinWinRef(plan: FightPlan, since: number, ms: number, w: number, bodies: readonly [Body, Body], extra: RefExtra, f: FightFrame, from?: RefPose): { pose: RefPose; extra: RefExtra } {
  const o = from ?? blank();
  const last = plan.events[plan.events.length - 1];
  const loser = last.k === "pin" ? ((1 - last.by) as 0 | 1) : ((1 - Math.max(0, w)) as 0 | 1);
  const lb = bodies[loser];
  // where he counted (beside the loser's shoulders), then beside the winner
  const knelt = clearOf({ x: lerp(lb.x, lb.hx, 0.7), z: Math.min(lb.z, lb.hz) - 0.42 }, bodies, SLAP.gap);
  extra.kneel = 1 - smooth(PIN_END.upMs, PIN_END.upMs + 380, since);
  extra.slap = extra.kneel;
  extra.hand = slapHand(since + slapTimes(3)[2], 3);
  let x = knelt.x;
  let z = knelt.z;
  let faceCam = 0;
  let look = { x: 0.5 * (lb.x + lb.hx), z: 0.5 * (lb.z + lb.hz) };
  const r = w >= 0 ? smooth(PIN_END.upMs + 200, PIN_END.raiseMs + 300, since) : 0;
  if (w >= 0 && r > 0) {
    const wb = bodies[w];
    const side = wb.x > 0 ? -1 : 1;
    x = lerp(x, wb.x + side * REF.raiseOff, r);
    z = lerp(z, wb.z - 0.22, r);
    const om = f.phase === "outro" ? f.koMs : -1;
    const MEDAL = PIN_MEDAL_AT;
    const medal = om < 0 ? 0 : smooth(MEDAL - 450, MEDAL - 120, om) * (1 - smooth(MEDAL + AWARD.dropMs, MEDAL + AWARD.dropMs + 350, om));
    faceCam = 0.75 * r * (1 - medal);
    look = { x: wb.x, z: wb.z + 2 * (1 - medal) };
    o.raiseSide = -side;
    o.raise = smooth(PIN_END.raiseMs, PIN_END.raiseMs + 350, since) * (1 - medal);
    o.medal = medal;
  }
  const p = clearOf({ x, z }, bodies, extra.kneel > 0.5 ? SLAP.gap : REF.gap);
  o.gait = r > 0.02 && r < 0.98 ? 0.7 : 0;
  o.step = ms * 0.0115;
  o.x = p.x;
  o.z = p.z;
  o.count = o.wave = o.part = o.chop = o.point = 0;
  o.crouch = 0.4 * extra.kneel;
  const toLook = Math.atan2(look.x - p.x, look.z - p.z);
  o.yaw = faceCam > 0 ? lerpYaw(toLook, 0, faceCam) : toLook;
  return { pose: o, extra };
}

/** a decision: to the centre, a wrist of each through the cards and the suspense, then the winner's hand */
function decisionRef(plan: FightPlan, f: FightFrame, ms: number, winner: number, bodies: readonly [Body, Body], extra: RefExtra): { pose: RefPose; extra: RefExtra } {
  const D = FIGHT_V3.decision;
  const om = f.koMs;
  const o = blank();
  const st = decisionStage(f, winner);
  // from his spot at the back to the centre, a step in front of the fighters' line
  const c = smooth(DECISION.centre[0], DECISION.centre[1], om);
  o.x = 0;
  o.z = lerp(REF.homeZ, DECISION.z - 0.04, c);
  o.gait = c > 0.02 && c < 0.98 ? 0.8 : 0;
  o.step = ms * 0.0115;
  // a wrist of each from the cards to the end: at the raise the winner's goes up with his hand
  extra.hold = st.hold;
  o.yaw = lerpYaw(Math.atan2(0 - o.x, 0.4 - o.z), 0, smooth(DECISION.centre[1] - 400, DECISION.centre[1], om));
  if (st.winner >= 0) {
    const side = st.winner === 0 ? -1 : 1;
    o.raiseSide = side;
    // the hand he holds goes up; later the medal, turned to the winner
    const MEDAL = DECISION_MEDAL_AT;
    const medal = smooth(MEDAL - 450, MEDAL - 120, om) * (1 - smooth(MEDAL + AWARD.dropMs, MEDAL + AWARD.dropMs + 350, om));
    o.raise = smooth(D.raiseAt, D.raiseAt + 260, om) * (1 - medal);
    o.medal = medal;
    if (medal > 0) {
      const wb = bodies[st.winner];
      o.x = lerp(o.x, wb.x - side * REF.raiseOff, smooth(MEDAL - 900, MEDAL - 450, om));
      o.yaw = lerpYaw(0, Math.atan2(wb.x - o.x, wb.z - o.z), medal);
    }
  }
  const p = clearOf({ x: o.x, z: o.z }, bodies, 0.4);
  o.x = p.x;
  o.z = p.z;
  return { pose: o, extra };
}

/* ── the decision's ceremony ──────────────────────────────────────────────────────────────────── */

export type DecisionStage = {
  /** ms into the outro */
  om: number;
  /** 0..1 both fighters stepped in to the centre, either side of the referee */
  centre: number;
  /** 0..1 a wrist of each in the referee's hands */
  hold: number;
  /** 0..1 the suspense: the lights down, the spots sweeping, the hush */
  dim: number;
  /** the two spots during the suspense: the stage x of each (they cross between the fighters, mirror images) */
  spots: [number, number];
  /** 0..1 the raise (0 before it: everything that follows the winner is gated by it) */
  raise: number;
  /** the winner once the hand is raised, else -1 */
  winner: number;
  /** ms since the raise (-1 before it) */
  since: number;
  /** 0..1 the celebration */
  celebrate: number;
};

/**
 * The decision's outro at frame `f` (a decision's "outro" phase; zeros otherwise). Before the raise
 * nothing here depends on `winner`: the same numbers for a decision either way.
 */
export function decisionStage(f: FightFrame, winner: number): DecisionStage {
  const D = FIGHT_V3.decision;
  const o: DecisionStage = { om: -1, centre: 0, hold: 0, dim: 0, spots: [-DECISION.x, DECISION.x], raise: 0, winner: -1, since: -1, celebrate: 0 };
  if (f.phase !== "outro" || !f.outro || f.outro.kind !== "decision") return o;
  const om = f.koMs;
  o.om = om;
  o.centre = smooth(DECISION.centre[0], DECISION.centre[1], om);
  o.hold = smooth(DECISION.hold[0], DECISION.hold[1], om);
  const w = shown(f, winner);
  // the suspense: in over 500 ms; the spots cross faster and faster (the same either way)
  const u = clamp01((om - D.suspenseAt) / (D.raiseAt - D.suspenseAt));
  o.dim = smooth(D.suspenseAt - 200, D.suspenseAt + 500, om) * (w >= 0 ? 1 - smooth(D.raiseAt, D.raiseAt + 700, om) : 1);
  const ph = Math.PI * (2.2 * u + 3.3 * u * u);
  const sx = DECISION.x * Math.cos(ph);
  o.spots = [-sx, sx];
  if (w >= 0) {
    o.winner = w;
    o.since = om - D.raiseAt;
    o.raise = smooth(D.raiseAt, D.raiseAt + 260, om);
    o.celebrate = smooth(D.celebrateAt, D.celebrateAt + 600, om);
    // both spots onto the winner
    const wx = w === 0 ? -DECISION.x : DECISION.x;
    const snap = clamp01(o.since / DECISION.snapMs);
    o.spots = [lerp(o.spots[0], wx, snap), lerp(o.spots[1], wx, snap)];
  }
  return o;
}

/**
 * The lights and the venue for a v3 outro (null: leave them as a round has them). `key` and
 * `house` scale the ring's key light and the house (1 as is); `spot` is the follow spot's stage x
 * and intensity (0: off, the player's pick light as usual); `beams` the ring rigs' two beams (stage
 * x each, and how bright); `pyro` ms since the posts fired (-1: not).
 */
export type ShowLights = { key: number; house: number; spot: { x: number; i: number }; beams: { x: [number, number]; amt: number }; pyro: number; /** ms into the outro (the hall beams' sweep) */ ms: number };

export function lightsV3(plan: FightPlan, f: FightFrame, winner: number): ShowLights | null {
  if (f.phase !== "outro" || !f.outro) return null;
  const om = f.koMs;
  if (f.outro.kind === "decision") {
    const d = decisionStage(f, winner);
    const flare = d.since >= 0 ? Math.exp(-d.since / 450) : 0;
    return {
      key: 1 - (1 - DECISION.dim) * d.dim + 0.6 * flare,
      house: 1 - (1 - DECISION.houseDim) * d.dim,
      spot: { x: d.spots[0], i: 36 * d.dim + (d.since >= 0 ? 30 * (1 - d.celebrate * 0.4) : 0) },
      beams: { x: d.spots, amt: Math.max(d.dim, d.since >= 0 ? 1 - smooth(2400, 3200, d.since) : 0) },
      pyro: d.since >= 0 ? d.since : -1,
      ms: om,
    };
  }
  // a pin win: the posts fire at the bell, the spot on the winner
  const w = shown(f, winner);
  const wx = w === 0 ? -STANCE_X : STANCE_X;
  const P = FIGHT_V3.pin;
  const on = w >= 0 && f.outro.phase !== "replay" ? 1 : 0;
  return { key: 1, house: 1, spot: { x: wx, i: 26 * on }, beams: { x: [wx, wx], amt: on * (1 - smooth(P.bellMs - 600, P.bellMs, om)) + on * smooth(P.bellMs + P.replayMs, P.bellMs + P.replayMs + 400, om) }, pyro: w >= 0 ? (om < P.bellMs ? om - 150 : om - (P.bellMs + P.replayMs)) : -1, ms: om };
}

/** the crowd's hush over the suspense (0..1, the same either way), and the mood it leaves (phones up, leaning in, quiet) */
export function hushOf(f: FightFrame): number {
  if (f.phase !== "outro" || !f.outro || f.outro.kind !== "decision") return 0;
  const D = FIGHT_V3.decision;
  const om = f.koMs;
  return smooth(D.suspenseAt - 300, D.suspenseAt + 600, om) * (1 - smooth(D.raiseAt - 80, D.raiseAt + 40, om));
}

export function hushMood(m: CrowdMood, k: number): CrowdMood {
  if (k <= 0) return m;
  m.energy = lerp(m.energy, 0.1, k);
  m.stand = lerp(m.stand, 0.8, k);
  m.arms *= 1 - k;
  m.clap *= 1 - k;
  m.wave *= 1 - k;
  m.beat *= 1 - k;
  m.boo *= 1 - k;
  m.flash *= 1 - 0.8 * k;
  m.hands = lerp(m.hands, 0.35, k);
  m.lean = lerp(m.lean, 1, k);
  m.phones = lerp(m.phones, 0.6, k);
  return m;
}

/* ── the medal ────────────────────────────────────────────────────────────────────────────────── */

/** ms into the outro the medal comes down: a pin's after its replay and the result card; a decision's in the celebration */
export const PIN_MEDAL_AT = FIGHT_V3.pin.bellMs + FIGHT_V3.pin.replayMs + AWARD.hangDelayMs;
export const DECISION_MEDAL_AT = FIGHT_V3.decision.celebrateAt + 450;

/** the medal on `side` (0..1), only the winner's and only after the official end (a KO: as v2) */
export function awardV3(side: number, winner: number, plan: FightPlan, real: FightFrame | null): number {
  if (!real) return 0;
  if (real.phase === "ko") return awardAt(side, winner, real);
  if (real.phase !== "outro" || shown(real, winner) !== side) return 0;
  const at = plan.end.how === "decision" ? DECISION_MEDAL_AT : PIN_MEDAL_AT;
  return clamp01((real.koMs - at) / AWARD.dropMs);
}

/* ── the graphics' text ───────────────────────────────────────────────────────────────────────── */

/** a judge's card as announced before the raise: high–low, no corner ("29–28") */
export const cardText = (c: readonly [number, number]) => `${Math.max(c[0], c[1])}–${Math.min(c[0], c[1])}`;

/** the round card's line under "ROUND 2" in a v3 fight */
export const V3_ROUND_LINE = `${FIGHT_V3.roundMs / 1000} SECONDS · KO, PIN OR THE JUDGES`;

/** the break countdown: whole seconds to the bell (rounded up), shown until the round card */
export const breakCountdown = (f: FightFrame): number => (f.phase === "break" ? Math.ceil(f.breakLeftMs / 1000) : 0);

/* ── the camera ───────────────────────────────────────────────────────────────────────────────── */

export type ShotV3Kind = Shot["kind"] | "takedown" | "flying" | "mat" | "centre" | "suspense" | "raise";
export type ShotV3 = { kind: ShotV3Kind; focus: number; since: number; side: number; key: number };

type Cut = { kind: ShotV3Kind; focus: number; start: number; end: number };
const cuts3 = new WeakMap<FightPlan, Cut[]>();

/** the v3 cut list: v2's close-ups (big blows, knockdowns, long clinches) and the new moves' */
function cutsV3(p: FightPlan): Cut[] {
  let c = cuts3.get(p);
  if (c) return c;
  c = [];
  let free = 0;
  const ev = p.events;
  for (let n = 0; n < ev.length; n++) {
    const e = ev[n];
    if (e.start < free) continue;
    if (e.k === "takedown") {
      // tight on the shot and the slam; a chain that follows on the canvas stays in one low shot
      let end = e.end + 200;
      let m = n + 1;
      while (e.out === "hit" && m < ev.length && (ev[m].k === "ground" || ev[m].k === "pin")) end = ev[m++].end + 250;
      c.push({ kind: "takedown", focus: 1 - e.by, start: e.start + Math.round(e.d * 0.1), end: Math.min(end, e.end + 200) });
      if (end > e.end + 200) c.push({ kind: "mat", focus: 1 - e.by, start: e.end + 200, end });
      free = end + 1800;
    } else if (e.k === "flying") {
      // low, from the climb through the dive to the landing
      c.push({ kind: "flying", focus: e.by, start: e.start + 80, end: e.hit + 900 });
      free = e.hit + 900 + 2000;
      if (e.out === "hit" && !e.down && !e.ko) {
        let m = n + 1;
        let end = e.hit + 900;
        while (m < ev.length && (ev[m].k === "ground" || ev[m].k === "pin")) end = ev[m++].end + 250;
        if (end > e.hit + 900) {
          c.push({ kind: "mat", focus: 1 - e.by, start: e.hit + 900, end });
          free = end + 1800;
        }
      }
    } else if ((e.k === "pin" || e.k === "ground") && !c.some((x) => x.kind === "mat" && x.start <= e.start && x.end >= e.end)) {
      c.push({ kind: "mat", focus: 1 - e.by, start: e.start, end: e.end + 250 });
      free = e.end + 1800;
    } else if (e.k === "strike" && e.out === "hit" && !e.ko && (e.down || e.dmg >= 11)) {
      const start = e.hit - 260;
      if (e.down) {
        c.push({ kind: "punch", focus: 1 - e.by, start, end: e.hit + 420 });
        c.push({ kind: "down", focus: 1 - e.by, start: e.hit + 420, end: e.end });
        free = e.end;
      } else {
        c.push({ kind: "punch", focus: 1 - e.by, start, end: e.hit + 1250 });
        free = e.hit + 1250 + 2600;
      }
    } else if (e.k === "down") {
      const last = c[c.length - 1];
      const cutAt = e.end - 700 - 250;
      if (last && last.kind === "down" && last.focus === e.by && last.end >= e.start) last.end = Math.max(last.start + 400, cutAt);
      else c.push({ kind: "down", focus: e.by, start: e.start, end: Math.max(e.start + 400, cutAt) });
      free = e.end + 1800;
    } else if (e.k === "clinch" && e.d >= 1900) {
      c.push({ kind: "two", focus: -1, start: e.start + 200, end: e.end - 100 });
      free = e.end + 2600;
    }
  }
  // a pin that wins it: the mat shot runs to the end of the round
  if (p.end.how === "pin" && c.length) {
    const lc = c[c.length - 1];
    if (lc.kind === "mat" || lc.kind === "takedown" || lc.kind === "flying") lc.end = Math.max(lc.end, p.koStart);
  }
  cuts3.set(p, c);
  return c;
}

/** the v3 shot at show ms (`f` the frame at ms): v2's intro, round and KO shots, the new moves, the breaks at their own length, the endings */
export function shotV3(p: FightPlan, f: FightFrame, ms: number, winner: number): ShotV3 {
  if (f.phase === "intro" || f.phase === "ko") return shotAt(p, f, ms, winner);
  if (f.phase === "break") {
    const into = f.breakMs - f.breakLeftMs;
    if (f.cardT > 0) return { kind: "wide", focus: -1, since: into - (f.breakMs - FIGHT.cardMs), side: f.round % 2 ? 1 : -1, key: 100 + f.round * 2 + 1 };
    return { kind: "corner", focus: f.round % 2 ? 0 : 1, since: into, side: 1, key: 100 + f.round * 2 };
  }
  if (f.phase === "outro" && f.outro) {
    const o = f.outro;
    const om = f.koMs;
    if (o.kind === "decision") {
      const D = FIGHT_V3.decision;
      if (o.phase === "bell") return { kind: "wide", focus: -1, since: om, side: 1, key: 950 };
      if (o.phase === "cards") return { kind: "centre", focus: -1, since: om - D.cardsAt, side: 1, key: 951 };
      if (o.phase === "suspense") return { kind: "suspense", focus: -1, since: om - D.suspenseAt, side: 1, key: 952 };
      const w = shown(f, winner);
      if (o.phase === "raise") return { kind: "raise", focus: w, since: om - D.raiseAt, side: 1, key: 953 };
      return { kind: "hero", focus: w, since: om - D.celebrateAt, side: 1, key: 954 };
    }
    const P = FIGHT_V3.pin;
    const w = shown(f, winner);
    if (o.phase === "bell") return { kind: "raise", focus: w, since: om, side: 1, key: 960 };
    if (o.phase === "replay") return { kind: "replay", focus: 1 - w, since: om - P.bellMs, side: 1, key: 961 };
    return { kind: "hero", focus: w, since: om - P.bellMs - P.replayMs, side: 1, key: 962 };
  }
  const cuts = cutsV3(p);
  let k = -1;
  let lo = 0;
  let hi = cuts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cuts[mid].start <= ms) {
      k = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (k >= 0 && ms < cuts[k].end) {
    const c = cuts[k];
    return { kind: c.kind, focus: c.focus, since: ms - c.start, side: k % 2 ? -1 : 1, key: 1 + k * 2 };
  }
  const r0 = p.roundStart[f.round - 1];
  const from = k >= 0 ? cuts[k].end : r0;
  return { kind: "wide", focus: -1, since: ms - Math.max(from, r0), side: (k + f.round) % 2 ? -1 : 1, key: 2 + k * 2 + f.round * 1000 };
}

/* ── the shake ────────────────────────────────────────────────────────────────────────────────── */

/** v3 trauma: v2's (strikes) plus the slams, the dives, ground-and-pound's punches and a pin's slaps */
export function traumaV3(p: FightPlan, ms: number): number {
  let tr = traumaAt(p, ms);
  const i = eventIndexAt(p, ms);
  for (let j = i; j >= 0 && j >= i - 3; j--) {
    const e = p.events[j];
    if (e.k === "takedown") {
      const age = ms - e.hit;
      if (age < 0 || age > 900) continue;
      tr += (e.out === "hit" ? 0.45 + Math.min(0.5, e.dmg / 28) + (e.kind === "slam" || e.kind === "suplex" ? 0.2 : 0) : 0.14) * Math.exp(-age / 230);
    } else if (e.k === "flying") {
      const age = ms - e.hit;
      if (age < 0 || age > 900) continue;
      // a dodged one still hits the canvas
      tr += (e.out === "hit" ? 0.5 + Math.min(0.45, e.dmg / 24) + (e.down || e.ko ? 0.3 : 0) : e.out === "block" ? 0.2 : 0.32) * Math.exp(-age / 240);
    } else if (e.k === "ground") {
      for (const at of groundPunches(e)) {
        const age = ms - at;
        if (age >= 0 && age < 500) tr += 0.12 * Math.exp(-age / 120);
      }
    } else if (e.k === "pin") {
      for (const at of slapTimes(e.count)) {
        const age = ms - (e.start + at);
        if (age >= 0 && age < 400) tr += 0.05 * Math.exp(-age / 90);
      }
    }
  }
  return Math.min(1, tr);
}

/** ground-and-pound: when each punch lands (show ms): `n` of them spread over the beat, the middle one on its damage moment */
export function groundPunches(e: TimedEvent): number[] {
  if (e.k !== "ground") return [];
  const n = Math.max(1, Math.min(4, e.n ?? 3));
  const out: number[] = [];
  const span = e.d * 0.7;
  const first = e.hit - span * (Math.floor((n - 1) / 2) / Math.max(1, n));
  for (let k = 0; k < n; k++) out.push(Math.round(first + (k * span) / Math.max(1, n)));
  return out;
}

/* ── stamina ──────────────────────────────────────────────────────────────────────────────────── */

const STAM_STEP = 50;
const COST = { jab: 0.035, hook: 0.06, kick: 0.075, slam: 0.09 } as const;
const stamCache = new WeakMap<FightPlan, Float32Array>();

/** 0..1 gas left per fighter at show ms (v3: as fight/stamina.ts, the new moves cost and hurt too; the breaks are the script's) */
export function staminaV3(p: FightPlan, ms: number): [number, number] {
  let tb = stamCache.get(p);
  if (!tb) {
    const n = Math.ceil(p.total / STAM_STEP) + 2;
    tb = new Float32Array(n * 2);
    const st = [1, 1];
    let ev = 0;
    for (let k = 0; k < n; k++) {
      const t = k * STAM_STEP;
      let inBreak = t < (p.roundStart[0] ?? 0);
      for (let r = 0; r < p.roundEnd.length - 1; r++) if (t >= p.roundEnd[r] && t < p.roundStart[r + 1]) inBreak = true;
      for (const s of [0, 1]) st[s] = Math.min(1, st[s] + (inBreak ? 0.11 : 0.012 * (0.5 + 0.5 * st[s])) * (STAM_STEP / 1000));
      while (ev < p.events.length && p.events[ev].hit < t + STAM_STEP) {
        const e = p.events[ev++];
        if (e.k === "strike") {
          const miss = e.out === "miss" || e.out === "dodge";
          st[e.by] -= COST[e.kind] * (miss ? 1.45 : 1);
          if (e.out === "hit") st[1 - e.by] -= 0.004 * e.dmg + (e.down ? 0.12 : 0);
          else if (e.out === "block") st[1 - e.by] -= 0.012;
        } else if (e.k === "clinch") {
          st[e.by] -= 0.015;
          st[1 - e.by] += 0.02;
        } else if (e.k === "down") st[e.by] += 0.18;
        else if (e.k === "takedown") {
          st[e.by] -= e.out === "hit" ? 0.07 : 0.11;
          if (e.out === "hit") st[1 - e.by] -= 0.05 + 0.004 * e.dmg;
        } else if (e.k === "flying") {
          st[e.by] -= e.out === "hit" ? 0.08 : 0.13;
          if (e.out === "hit") st[1 - e.by] -= 0.06 + 0.004 * e.dmg;
        } else if (e.k === "ground") {
          st[e.by] -= 0.03;
          st[1 - e.by] -= 0.03 + 0.003 * e.dmg;
        } else if (e.k === "pin") {
          st[e.by] -= 0.02;
          st[1 - e.by] -= 0.05;
        }
      }
      for (const s of [0, 1]) {
        st[s] = Math.max(0.06, Math.min(1, st[s]));
        tb[k * 2 + s] = st[s];
      }
    }
    stamCache.set(p, tb);
  }
  const n = tb.length / 2;
  const x = Math.max(0, Math.min(n - 1.001, ms / STAM_STEP));
  const k = Math.floor(x);
  const a = x - k;
  return [tb[k * 2] * (1 - a) + tb[(k + 1) * 2] * a, tb[k * 2 + 1] * (1 - a) + tb[(k + 1) * 2 + 1] * a];
}

/** the knockdown-count beat for the crowd's pin chant: 1 on each slap, fading */
export const pinBeat = (e: TimedEvent, ms: number) => (e.k === "pin" ? countBeat(ms - e.start, PIN_COUNT.firstMs, PIN_COUNT.stepMs, e.count) : 0);
