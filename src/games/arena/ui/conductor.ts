"use client";

/**
 * Plays the arena's sounds off the show clock (`arenaShow.elapsed()`), so the 3D scenes and the
 * flat view sound the same and nothing is wired into the renderers. The script is turned into a
 * list of timed cues up front; a light loop fires each cue as the clock passes it.
 *
 * A skip (or a long-hidden tab) jumps the clock: cues jumped over by more than LATE_MS are dropped
 * instead of all firing at once.
 */
import type { ArenaGameId } from "../config";
import type { AnyScript } from "../engine";
import { arenaShow } from "./showStore";
import { DOWN_COUNT, FIGHT, RACE, fightOf, fightPlan, showDuration } from "./timeline";
import { sfx } from "./sound";

type Cue = { at: number; play: () => void };

const LATE_MS = 250;

function fightCues(script: AnyScript, game: ArenaGameId, won: boolean | null): Cue[] {
  const p = fightPlan(fightOf(script)!);
  const cues: Cue[] = [{ at: 0, play: () => sfx.fightStart() }];
  p.roundStart.forEach((t, r) => r > 0 && cues.push({ at: t, play: () => sfx.roundBell() }));
  p.roundEnd.forEach((t, r) => r < p.roundEnd.length - 1 && cues.push({ at: t, play: () => sfx.roundBell() }));
  for (const e of p.events) {
    if (e.k === "strike") {
      if (e.ko) continue; // the KO has its own cue
      if (e.out === "hit") {
        cues.push({ at: e.hit, play: () => sfx.hit(e.down ? 1 : e.dmg / 15) });
        if (e.down) cues.push({ at: e.hit + 380, play: () => sfx.knockdown() });
      } else if (e.out === "block") cues.push({ at: e.hit, play: () => sfx.block() });
      else cues.push({ at: e.hit - 60, play: () => sfx.whiff(e.kind === "hook" || e.kind === "slam" || e.dmg >= 10) });
    } else if (e.k === "down") {
      for (let n = 0; n < e.count; n++) cues.push({ at: e.start + DOWN_COUNT.firstMs + n * DOWN_COUNT.stepMs, play: () => sfx.count() });
      cues.push({ at: e.end - DOWN_COUNT.riseMs, play: () => sfx.rise() });
    } else if (e.k === "taunt" && game === "moncock-fight") {
      cues.push({ at: e.start, play: () => sfx.crow() });
    }
  }
  cues.push({ at: p.koHit, play: () => sfx.ko() });
  // the ref's count over the loser: 300 ms into the outro, one number per 330 ms
  for (let n = 0; n < 10; n++) cues.push({ at: p.koStart + 300 + n * 330, play: () => sfx.count() });
  // a spectator with no bet (won === null) gets the crowd, not a win or lose sting
  if (won !== null) cues.push({ at: p.koStart + FIGHT.countMs - 200, play: () => (won ? sfx.win(true) : sfx.lose()) });
  return cues;
}

function raceCues(script: AnyScript, won: boolean | null): Cue[] {
  if (script.kind !== "race") return [];
  const winnerLane = script.order[0];
  const winAt = RACE.introMs + script.splits[winnerLane][script.splits[winnerLane].length - 1] * RACE.runMs;
  const cues: Cue[] = [{ at: RACE.introMs, play: () => sfx.raceStart() }];
  // the pack speeds up into the final stretch
  cues.push({ at: RACE.introMs + RACE.runMs * 0.75, play: () => sfx.hooves(1.4) });
  cues.push({ at: winAt, play: () => sfx.finish() });
  if (won !== null) cues.push({ at: winAt + 600, play: () => (won ? sfx.win(true) : sfx.lose()) });
  return cues;
}

/** start sounding the current round; returns a stop function */
export function conduct(game: ArenaGameId, script: AnyScript, won: boolean | null): () => void {
  const cues = (script.kind === "race" ? raceCues(script, won) : fightCues(script, game, won)).sort((a, b) => a.at - b.at);
  const end = showDuration(script);
  let next = 0;
  let last = -1;
  let lastSkipped = 0;
  let raf = 0;
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    const now = arenaShow.elapsed();
    if (now < 0 || !arenaShow.get().round) return stop();
    // a jump: "skip" moved the clock, or the tab was hidden for a while. A slow frame (the 3D scene
    // compiling can stall a second) is not a jump: its cues still play, just a little late
    const skipped = arenaShow.get().round?.skipped ?? 0;
    const jumped = skipped !== lastSkipped || now - last > 3000;
    lastSkipped = skipped;
    while (next < cues.length && cues[next].at <= now) {
      const c = cues[next++];
      // jumped over: drop it rather than fire a burst. The cue at the skip target itself still plays.
      if (jumped && now - c.at > LATE_MS) continue;
      try {
        c.play();
      } catch {}
    }
    last = now;
    if (now >= end) return stop();
    // the crowd stays on through the whole show (also for a viewer who turned the sound on late)
    if (now > 0) sfx.crowd();
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    sfx.end();
  };
  raf = requestAnimationFrame(tick);
  return stop;
}
