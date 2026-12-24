/**
 * The power boosts on stage (v0.6): the bridge between the room (ui/useLiveArena.ts writes it) and
 * whatever draws them (ui/three/boost/BoostFx.tsx in the fight scenes, BoostOverlay.tsx over the
 * stage). No three.js here. Like `arenaShow`, drawers read `boostStage` inside their own frame loop
 * and subscribe only for coarse changes.
 *
 * Each boost plays for BOOST.fxMs on THIS screen from `start` (performance.now()). A boost seen
 * within BOOST.syncMs of being bought starts from its own moment, the same for everyone watching;
 * one that arrives later (the room re-reads the round every few seconds) starts when it arrives;
 * one first seen more than BOOST.staleMs after it was bought (a reload mid-fight) doesn't play.
 * A boost is visual only: nothing here touches the fight, its clock or its result.
 */
import { BOOST, boostId } from "../../../live/boost";
import type { LiveGame } from "../../../live/schedule";
import type { LiveBoost } from "../../../live/types";

export type BoostOnStage = {
  id: string;
  game: LiveGame;
  slot: number;
  /** the boosted fighter: 0 = red corner, 1 = blue */
  pick: number;
  /** the fighter's name */
  fighter: string;
  /** who bought it (a shortened wallet; "you" in demo) */
  name: string;
  /** server ms it was bought */
  at: number;
  /** performance.now() it starts playing here; -1: it arrived too late to play */
  start: number;
  /** bought by this viewer */
  mine: boolean;
};

type State = { game: LiveGame | null; slot: number | null; items: BoostOnStage[] };
type Listener = () => void;

let state: State = { game: null, slot: null, items: [] };
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

/** a boost's strength at `ms` into it: up in 350 ms, held, down over the last 1.2 s (0 outside) */
export function boostEnvelope(ms: number, len: number = BOOST.fxMs): number {
  if (ms < 0 || ms >= len) return 0;
  const up = Math.min(1, ms / 350);
  const down = Math.min(1, (len - ms) / 1200);
  return Math.min(up, down);
}

export type BoostInput = LiveBoost & { fighter: string; mine: boolean };

export const boostStage = {
  get: () => state,
  /**
   * The round's boosts as the room has them (`serverNow`: the room's estimate of the server clock).
   * Keeps the start of every boost already known; returns the boosts new to this screen that will
   * play (for the crowd's surge).
   */
  set(game: LiveGame, slot: number, list: readonly BoostInput[], serverNow: number, perfNow: number = performance.now()): BoostOnStage[] {
    const same = state.game === game && state.slot === slot;
    const known = new Map((same ? state.items : []).map((b) => [b.id, b]));
    const fresh: BoostOnStage[] = [];
    const items = list.map((b) => {
      const id = boostId(b);
      const was = known.get(id);
      const name = b.user ? `@${b.user.name}` : b.name;
      if (was) return was.fighter === b.fighter && was.mine === b.mine && was.name === name ? was : { ...was, fighter: b.fighter, mine: b.mine, name };
      const age = serverNow - b.at;
      const start = age > BOOST.staleMs ? -1 : perfNow - Math.min(Math.max(age, 0), BOOST.syncMs);
      const item: BoostOnStage = { id, game, slot, pick: b.pick, fighter: b.fighter, name, at: b.at, start, mine: b.mine };
      if (start >= 0) fresh.push(item);
      return item;
    });
    const changed = !same || items.length !== state.items.length || items.some((b, i) => b !== state.items[i]);
    if (changed) {
      state = { game, slot, items };
      emit();
    }
    return fresh;
  },
  clear() {
    if (!state.items.length && state.game === null) return;
    state = { game: null, slot: null, items: [] };
    emit();
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  /**
   * How powered up fighter `pick` is at `perfNow` (0 … 1, the strongest boost playing on it) and the
   * newest boost playing on it (null: none).
   */
  levelOn(pick: number, perfNow: number = performance.now(), game?: LiveGame): { k: number; item: BoostOnStage | null; ms: number } {
    let k = 0;
    let item: BoostOnStage | null = null;
    let ms = 0;
    if (game && state.game !== game) return { k, item, ms };
    for (const b of state.items) {
      if (b.pick !== pick || b.start < 0) continue;
      const t = perfNow - b.start;
      const e = boostEnvelope(t);
      if (e <= 0) continue;
      k = Math.max(k, e);
      if (!item || b.start > item.start) {
        item = b;
        ms = t;
      }
    }
    return { k, item, ms };
  },
  /** the boosts playing at `perfNow`, newest first */
  playing(perfNow: number = performance.now()): BoostOnStage[] {
    return state.items.filter((b) => b.start >= 0 && boostEnvelope(perfNow - b.start) > 0).sort((a, b) => b.start - a.start);
  },
};
