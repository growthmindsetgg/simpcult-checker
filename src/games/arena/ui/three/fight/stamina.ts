/**
 * Stamina: how much gas each fighter has left, a pure function of the plan and the show clock (so
 * every viewer of a live round sees the same bars). Throwing costs (a whiff costs more than a
 * blow that lands), eating shots costs, clinching and footwork recover a little, the corner
 * between rounds recovers a lot. Sampled once per plan at 50 ms and interpolated.
 */
import type { BlowKind } from "../../../engine";
import type { FightPlan } from "../../timeline";

const STEP = 50;
const COST: Record<BlowKind, number> = { jab: 0.035, hook: 0.06, kick: 0.075, slam: 0.09 };
const cache = new WeakMap<FightPlan, Float32Array>();

function table(p: FightPlan): Float32Array {
  let tb = cache.get(p);
  if (tb) return tb;
  const n = Math.ceil(p.total / STEP) + 2;
  tb = new Float32Array(n * 2);
  const st = [1, 1];
  let ev = 0;
  for (let k = 0; k < n; k++) {
    const ms = k * STEP;
    // recovery: in the corner fast, in the fight slow (slower the more tired)
    let inBreak = ms < (p.roundStart[0] ?? 0);
    for (let r = 0; r < p.roundEnd.length - 1; r++) if (ms >= p.roundEnd[r] && ms < p.roundStart[r + 1]) inBreak = true;
    for (const s of [0, 1]) st[s] = Math.min(1, st[s] + (inBreak ? 0.11 : 0.012 * (0.5 + 0.5 * st[s])) * (STEP / 1000));
    // contacts in this step
    while (ev < p.events.length && p.events[ev].hit < ms + STEP) {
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
    }
    for (const s of [0, 1]) {
      st[s] = Math.max(0.06, Math.min(1, st[s]));
      tb[k * 2 + s] = st[s];
    }
  }
  cache.set(p, tb);
  return tb;
}

/** 0..1 stamina of each fighter at show `ms` */
export function staminaAt(p: FightPlan, ms: number, out: [number, number] = [1, 1]): [number, number] {
  const tb = table(p);
  const n = tb.length / 2;
  const x = Math.max(0, Math.min(n - 1.001, ms / STEP));
  const i = Math.floor(x);
  const f = x - i;
  for (const s of [0, 1] as const) out[s] = tb[i * 2 + s] * (1 - f) + tb[(i + 1) * 2 + s] * f;
  return out;
}
