/**
 * Dev only: stage a round of any arena game on demand, held on stage while the live shell polls,
 * so the crowd (and everything else) can be checked at exact beats with `window.__arenaT`.
 *
 *   await __crowdLab.stage("chog-fight", 0)   // the winner's index; returns the plan's key moments
 *   __crowdLab.release()
 */
import type { ArenaGameId } from "../../../config";
import { arenaShow } from "../../showStore";

let unhold: (() => void) | undefined;
let unsound: (() => void) | undefined;

export function installCrowdLab() {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return;
  const w = window as Window & { __crowdLab?: unknown; __arenaShow?: unknown };
  if (w.__crowdLab) return;
  w.__arenaShow = arenaShow;
  w.__crowdLab = {
    /** `sound`: also run the conductor for it (tap the page once first so the audio context exists) */
    async stage(game: ArenaGameId, winner = 0, hash = "63726f77642d6c61622d303030303030303030303030303030303030303030303030", sound = false, from = 0) {
      const [{ scriptFor }, { lineupFor }, { fightPlan }] = await Promise.all([import("../../../fair"), import("../../../engine"), import("../../timeline")]);
      const lineup = lineupFor(game, hash);
      const script = await scriptFor(game, lineup, winner, hash, "crowd-lab", 1);
      const staged = { game, lineup, pick: -1, round: { script, winner, startedAt: performance.now() - from, speed: 1, won: false } };
      unhold?.();
      arenaShow.set(staged);
      unhold = arenaShow.subscribe(() => {
        if (arenaShow.get().round !== staged.round) arenaShow.set(staged);
      });
      unsound?.();
      unsound = undefined;
      if (sound) {
        const { conduct } = await import("../../conductor");
        unsound = conduct(game, script, null);
      }
      if (script.kind === "fight") {
        const p = fightPlan(script);
        return { koHit: p.koHit, koStart: p.koStart, total: p.total, roundStart: p.roundStart, roundEnd: p.roundEnd, downs: p.events.filter((e) => e.k === "down").map((e) => e.start), bigHits: p.events.filter((e) => e.k === "strike" && e.out === "hit" && e.dmg >= 10).map((e) => e.hit) };
      }
      return { kind: "race" };
    },
    release() {
      unhold?.();
      unhold = undefined;
      unsound?.();
      unsound = undefined;
    },
  };
}
