/**
 * The bridge between the game shell (DOM) and whatever draws the show (a 3D scene or the flat
 * view). No three.js here. The shell writes; scenes read `arenaShow.get()` inside their frame
 * loop (no React re-render per frame) and subscribe only for coarse changes.
 */
import type { ArenaGameId } from "../config";
import type { AnyScript, Lineup } from "../engine";

export type ShowState = {
  game: ArenaGameId;
  /** the lineup on stage (the next round's while betting, the played one during a show) */
  lineup: Lineup | null;
  /** the entrant the player backs (-1: none yet) */
  pick: number;
  /** every contestant you back this round (you can back up to 3): the stage marks them all; `pick` leads */
  picks?: number[];
  /**
   * performance.now() when this round's betting closes and its show starts (the bell, the gates);
   * null when unknown (solo play). A scene can stage its pre-show (ring walks) off it: the lineup
   * is public while betting, the outcome is not.
   */
  closesAt?: number | null;
  /** the round being shown; null while betting */
  round: {
    script: AnyScript;
    winner: number;
    /** performance.now() when the show started */
    startedAt: number;
    /** 1 normally, faster with reduced motion */
    speed: number;
    /** the player won */
    won: boolean;
    /** show ms jumped over by "skip" (added to the clock) */
    skipped?: number;
  } | null;
};

type Listener = () => void;
let state: ShowState = { game: "chog-fight", lineup: null, pick: -1, round: null };
const listeners = new Set<Listener>();

export const arenaShow = {
  get: () => state,
  set(patch: Partial<ShowState>) {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  /** ms into the show (scaled by speed), or -1 while betting */
  elapsed(now = performance.now()): number {
    const r = state.round;
    return r ? (now - r.startedAt) * r.speed + (r.skipped ?? 0) : -1;
  },
};

/** the 3D stage flips this once it has drawn, so the shell can fade the flat view out */
let stageReady = false;
const readyListeners = new Set<Listener>();
export const arenaStage = {
  get ready() {
    return stageReady;
  },
  setReady(v: boolean) {
    stageReady = v;
    readyListeners.forEach((l) => l());
  },
  subscribe(l: Listener) {
    readyListeners.add(l);
    return () => void readyListeners.delete(l);
  },
};
