/**
 * Dev only: hand-made Chog Fight rounds the 3D scene can stage in place of the live one, to look at
 * moves the live schedule may not deal for hours (top-rope dives before script v6 is live, every
 * takedown, ground-and-pound). chog/world.ts reads `window.__chogDemo` (development builds only):
 *
 *   __chogDemo = "top"    v6 top-rope dives (each kind and outcome, d 3400–4200 ms) and a top-rope KO
 *   __chogDemo = "moves"  every takedown and throw, ground-and-pound, a near fall, and today's (v5) dives
 *   __chogDemo = "pre"    the ring walks even while a round is live (with `__chogPre` = ms to the bell)
 *   __chogT = <ms>        freezes the demo's show clock there (else it loops)
 *
 * `window.__chogDemoPlan` lists the events' starts and contacts. Three-free; never used in production.
 */
import type { FightEndV3, FightEventV3, FightRoundV3, FightScriptV3, FlyingKind, StrikeOutcome, TakedownKind } from "../../../engine";

type Beat = FightEventV3;

/** a round from beats back to back (the `at`s filled in) */
function rd(beats: Beat[]): FightRoundV3 {
  let at = 0;
  const events = beats.map((b) => {
    const e = { ...b, at } as FightEventV3;
    at += b.d;
    return e;
  });
  return { ms: at, events };
}
const circle = (d: number): Beat => ({ k: "circle", at: 0, d });
const hook = (by: number, dmg = 8): Beat => ({ k: "strike", at: 0, d: 1000, by, kind: "hook", out: "hit", dmg });
const fly = (by: number, kind: FlyingKind, out: StrikeOutcome, d: number, extra: { down?: true; ko?: true; top?: true } = {}): Beat => ({ k: "flying", at: 0, d, by, kind, out, dmg: out === "hit" ? 12 : 0, ...extra });
const td = (by: number, kind: TakedownKind, out: "hit" | "stuffed" = "hit"): Beat => ({ k: "takedown", at: 0, d: 1800, by, kind, out, dmg: out === "hit" ? 10 : 0 });
const gnp = (by: number, n = 3): Beat => ({ k: "ground", at: 0, d: 1200 + n * 180 + 100, by, dmg: 6, n });
const pin = (by: number, count: 1 | 2 | 3): Beat => ({ k: "pin", at: 0, d: 650 + (count - 1) * 650 + (count < 3 ? 380 : 0) + 520, by, count });
const script = (rounds: FightRoundV3[], breaks: number[], end: FightEndV3): FightScriptV3 => ({ kind: "fight", v: 5, story: "seesaw", rounds, breaks, end, hp: [60, 0], blows: [] });

const TOP: { top: true } = { top: true };

export const DEMOS: Record<string, FightScriptV3> = {
  top: script(
    [
      rd([circle(900), fly(0, "crossbody", "hit", 3800, TOP), pin(0, 2), circle(900), fly(1, "elbow", "hit", 3400, TOP), circle(900), fly(0, "knee", "dodge", 4200, TOP), circle(800), fly(1, "crossbody", "block", 3800, TOP), circle(800), fly(0, "elbow", "miss", 3600, TOP), circle(900)]),
      rd([circle(900), hook(1), fly(1, "knee", "hit", 4000, { ...TOP, down: true }), { k: "down", at: 0, d: 3200, by: 0, count: 4 }, circle(900), fly(0, "elbow", "hit", 4000, { ...TOP, ko: true })]),
    ],
    [5200],
    { how: "ko", round: 2 },
  ),
  moves: script(
    [
      rd([circle(900), td(0, "double-leg"), gnp(0, 4), pin(0, 2), circle(900), td(1, "suplex"), gnp(1, 3), circle(900), td(0, "slam"), circle(900), td(1, "clothesline"), circle(900), td(0, "spear"), pin(0, 1), circle(900)]),
      rd([circle(900), td(1, "double-leg", "stuffed"), circle(800), fly(0, "elbow", "hit", 2400), circle(800), fly(1, "crossbody", "hit", 2400), circle(800), fly(0, "knee", "dodge", 2400), circle(900), td(1, "slam"), gnp(1, 2), pin(1, 3)]),
    ],
    [5200],
    { how: "pin", round: 2 },
  ),
};
