/**
 * The show's clock, shared by the flat view and every 3D scene: given the script and the
 * milliseconds since the round started, where is everybody? Pure (no React, no three), so the
 * scenes, the flat view and the game shell agree on exactly when the show ends.
 */
import type { FightScript, RaceScript, Script } from "../engine";

export const FIGHT = { introMs: 1200, blowMs: 700, outroMs: 1600 } as const;
export const RACE = { introMs: 1000, runMs: 8000, outroMs: 1600 } as const;

/** total show length (ms) */
export function showDuration(s: Script): number {
  if (s.kind === "fight") return FIGHT.introMs + s.blows.length * FIGHT.blowMs + FIGHT.outroMs;
  const last = Math.max(...s.splits.map((l) => l[l.length - 1]));
  return RACE.introMs + last * RACE.runMs + RACE.outroMs;
}

/** reduced motion: the same show, faster */
export const showSpeed = (reducedMotion: boolean) => (reducedMotion ? 2.5 : 1);

export type FightFrame = {
  phase: "intro" | "fight" | "ko";
  /** the blow being thrown now (index into script.blows), -1 before the first */
  blow: number;
  /** 0..1 progress through the current blow (wind-up → hit ≈ 0.45 → recover) */
  blowT: number;
  /** HP after every blow that has LANDED (hit moment passed) */
  hp: [number, number];
  /** 0..1 through the KO outro (the loser falls, the winner celebrates) */
  koT: number;
};

export function fightFrame(s: FightScript, ms: number): FightFrame {
  if (ms < FIGHT.introMs) return { phase: "intro", blow: -1, blowT: 0, hp: [100, 100], koT: 0 };
  const t = ms - FIGHT.introMs;
  const i = Math.floor(t / FIGHT.blowMs);
  const hp: [number, number] = [100, 100];
  if (i >= s.blows.length) {
    for (const b of s.blows) hp[1 - b.by] = Math.max(0, hp[1 - b.by] - b.power);
    return { phase: "ko", blow: s.blows.length - 1, blowT: 1, hp, koT: Math.min(1, (t - s.blows.length * FIGHT.blowMs) / FIGHT.outroMs) };
  }
  const blowT = (t - i * FIGHT.blowMs) / FIGHT.blowMs;
  for (let k = 0; k < i || (k === i && blowT >= 0.45); k++) {
    const b = s.blows[k];
    hp[1 - b.by] = Math.max(0, hp[1 - b.by] - b.power);
  }
  return { phase: "fight", blow: i, blowT, hp, koT: 0 };
}

export type RaceFrame = {
  phase: "intro" | "run" | "finish";
  /** 0..1 distance covered per lane */
  progress: number[];
  /** lanes that have crossed the line, in finishing order */
  finished: number[];
  /** 0..1 through the outro */
  outroT: number;
};

/** distance 0..1 for a lane at normalised time u (the splits are cumulative times of each eighth) */
function laneAt(splits: number[], u: number): number {
  if (u <= 0) return 0;
  let prevT = 0;
  for (let k = 0; k < splits.length; k++) {
    if (u <= splits[k]) {
      const f = (u - prevT) / (splits[k] - prevT || 1);
      return (k + f) / splits.length;
    }
    prevT = splits[k];
  }
  return 1;
}

export function raceFrame(s: RaceScript, ms: number): RaceFrame {
  const lanes = s.splits.length;
  if (ms < RACE.introMs) return { phase: "intro", progress: new Array(lanes).fill(0), finished: [], outroT: 0 };
  const u = (ms - RACE.introMs) / RACE.runMs;
  const progress = s.splits.map((sp) => laneAt(sp, u));
  const finished = s.order.filter((lane) => u >= s.splits[lane][s.splits[lane].length - 1]);
  const last = Math.max(...s.splits.map((l) => l[l.length - 1]));
  if (u >= last) return { phase: "finish", progress, finished, outroT: Math.min(1, ((u - last) * RACE.runMs) / RACE.outroMs) };
  return { phase: "run", progress, finished, outroT: 0 };
}
