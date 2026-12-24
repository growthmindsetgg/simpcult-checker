"use client";

/**
 * Plays the arena's sounds off the show clock (`arenaShow.elapsed()`), so the 3D scenes and the
 * flat view sound the same and nothing is wired into the renderers. The script is turned into a
 * list of timed cues up front; a light loop fires each cue as the clock passes it.
 *
 * The crowd bed is not a cue: every tick it is set from the crowd's mood at the current show ms
 * (three/crowd/mood.ts, the same function that moves the spectators you see), so a late joiner,
 * a skip or a viewer who unmutes mid-show hears the room at the right level straight away.
 *
 * A skip (or a long-hidden tab) jumps the clock: cues jumped over by more than LATE_MS are dropped
 * instead of all firing at once.
 */
import type { ArenaGameId } from "../config";
import { PIN_COUNT, type AnyScript } from "../engine";
import { arenaShow } from "./showStore";
import { DOWN_COUNT, FIGHT, FIGHT_V3, TOP_ROPE, fightOf, fightPlan, showDuration, type FightPlan } from "./timeline";
import { BOO_MS, fightMood, newMood, raceMood } from "./three/crowd/mood";
import { LAP, LAPS, distancesAt, planOf } from "./three/molandak/layout";
import { photoPlanOf } from "./three/molandak/photo";
import { logCue, sfx } from "./sound";

export type Cue = { at: number; name: string; play: () => void };

const LATE_MS = 250;

/** a long rest's replay: a rush of air as it starts, and the blow again, softer, as the slow motion reaches it */
function restCues(p: FightPlan): Cue[] {
  return p.rests.flatMap((r, i) => {
    if (!r) return [];
    return [
      { at: r.from, name: `rest-replay:${i + 1}`, play: () => sfx.whiff(false) },
      { at: r.hit, name: `rest-replay-hit:${i + 1}`, play: () => sfx.hit(0.3) },
    ];
  });
}

export function fightCues(script: AnyScript, game: ArenaGameId, won: boolean | null): Cue[] {
  const p = fightPlan(fightOf(script)!);
  if (p.v3) return fightCuesV3(p, won);
  const cues: Cue[] = [{ at: 0, name: "walkout", play: () => sfx.walkout() }];
  cues.push({ at: p.roundStart[0], name: "bell:open", play: () => sfx.fightStart() });
  p.roundStart.forEach((t, r) => r > 0 && cues.push({ at: t, name: `bell:r${r + 1}`, play: () => sfx.roundBell() }));
  p.roundEnd.forEach((t, r) => r < p.roundEnd.length - 1 && cues.push({ at: t, name: `round-end:${r + 1}`, play: () => sfx.roundEnd() }));
  cues.push(...restCues(p));
  for (const e of p.events) {
    if (e.k === "strike") {
      if (e.ko) continue; // the KO has its own cue
      if (e.out === "hit") {
        cues.push({ at: e.hit, name: e.down ? "hit:down" : e.dmg >= 10 ? "hit:big" : "hit", play: () => sfx.hit(e.down ? 1 : e.dmg / 15) });
        if (e.down) cues.push({ at: e.hit + 380, name: "knockdown", play: () => sfx.knockdown() });
      } else if (e.out === "block") cues.push({ at: e.hit, name: "block", play: () => sfx.block() });
      else {
        const big = e.kind === "hook" || e.kind === "slam" || e.dmg >= 10;
        cues.push({ at: e.hit - 60, name: big ? "whiff:ooh" : "whiff", play: () => sfx.whiff(big) });
      }
    } else if (e.k === "down") {
      for (let n = 0; n < e.count; n++) cues.push({ at: e.start + DOWN_COUNT.firstMs + n * DOWN_COUNT.stepMs, name: `count:${n + 1}`, play: () => sfx.count(n + 1, false) });
      cues.push({ at: e.end - DOWN_COUNT.riseMs, name: "rise", play: () => sfx.rise() });
    } else if (e.k === "clinch" && e.d >= BOO_MS) {
      cues.push({ at: e.start + 500, name: "boo", play: () => sfx.boo((e.d - 500) / 1000) });
    } else if (e.k === "taunt") {
      cues.push({ at: e.start, name: game === "moncock-fight" ? "crow" : "taunt", play: () => (game === "moncock-fight" ? sfx.crow() : sfx.taunt()) });
    }
  }
  cues.push({ at: p.koHit, name: "ko", play: () => sfx.ko() });
  // the ref's count over the loser, the whole room counting with him: 300 ms into the outro, one number per 330 ms
  for (let n = 0; n < 10; n++) cues.push({ at: p.koStart + 300 + n * 330, name: `ko-count:${n + 1}`, play: () => sfx.count(n + 1, true) });
  cues.push({ at: p.koStart + FIGHT.countMs + FIGHT.replayMs, name: "celebrate", play: () => sfx.celebrate() });
  // a spectator with no bet (won === null) gets the crowd, not a win or lose sting
  if (won !== null) cues.push({ at: p.koStart + FIGHT.countMs - 200, name: won ? "win" : "lose", play: () => (won ? sfx.win(true) : sfx.lose()) });
  return cues;
}

/**
 * Chog Fight v3 (script v5): the v2 cues for the punches, the knockdowns and their counts, plus
 * the wrestling (the mat slam, a stuffed shot, the ground-and-pound, a flying move and its
 * wipeout), the referee's palm on each count of a pin and the kick-out roar, and three endings:
 * the KO as v2; the pin (the third slap with the bell and the eruption); the decision (the final
 * bell, a drum roll under the cards and the suspense, a thud per card, then the hand raise's sting
 * and roar). The win or lose sting comes after the deciding moment, never before it.
 * Chog Fight v6 (script v6) plays through here too; a flying move off the top rope (`top`) gets the
 * climb (the ropes creaking, the room rising: "rope-climb", as it reaches the corner) and the leap
 * (the rush of air: "top-leap", as it leaves the top rope) in place of the plain take-off ("fly"),
 * at timeline.TOP_ROPE's moments.
 */
function fightCuesV3(p: FightPlan, won: boolean | null): Cue[] {
  const cues: Cue[] = [{ at: 0, name: "walkout", play: () => sfx.walkout() }];
  const decision = p.end.how === "decision";
  cues.push({ at: p.roundStart[0], name: "bell:open", play: () => sfx.fightStart() });
  p.roundStart.forEach((t, r) => r > 0 && cues.push({ at: t, name: `bell:r${r + 1}`, play: () => sfx.roundBell() }));
  p.roundEnd.forEach((t, r) => {
    if (r < p.roundEnd.length - 1) cues.push({ at: t, name: `round-end:${r + 1}`, play: () => sfx.roundEnd() });
    else if (decision) cues.push({ at: t, name: "final-bell", play: () => sfx.finalBell() });
  });
  cues.push(...restCues(p));
  for (const e of p.events) {
    if (e.k === "strike" || e.k === "flying") {
      // v6: the climb and the leap (a dive that ends it too: the KO's own cue is its contact)
      if (e.k === "flying" && e.top) {
        const T = e.hit - e.start;
        cues.push({ at: e.start + Math.round(T * TOP_ROPE.corner), name: "rope-climb", play: () => sfx.ropeClimb() });
        cues.push({ at: e.start + Math.round(T * TOP_ROPE.perch), name: "top-leap", play: () => sfx.topLeap() });
      }
      if (e.ko) continue; // the KO has its own cue
      if (e.k === "flying" && !e.top) cues.push({ at: e.start + Math.round((e.hit - e.start) * 0.35), name: "fly", play: () => sfx.takeFlight() });
      if (e.out === "hit") {
        cues.push({ at: e.hit, name: e.down ? "hit:down" : e.dmg >= 10 ? "hit:big" : "hit", play: () => sfx.hit(e.down ? 1 : e.dmg / 15) });
        if (e.down) cues.push({ at: e.hit + 380, name: "knockdown", play: () => sfx.knockdown() });
      } else if (e.k === "flying") cues.push({ at: e.hit + 120, name: "wipeout", play: () => sfx.wipeout() });
      else if (e.out === "block") cues.push({ at: e.hit, name: "block", play: () => sfx.block() });
      else {
        const big = e.kind === "hook" || e.kind === "slam" || e.dmg >= 10;
        cues.push({ at: e.hit - 60, name: big ? "whiff:ooh" : "whiff", play: () => sfx.whiff(big) });
      }
    } else if (e.k === "takedown") {
      if (e.out === "hit") cues.push({ at: e.hit, name: "slam", play: () => sfx.matSlam(e.dmg / 15) });
      else cues.push({ at: e.hit, name: "stuffed", play: () => sfx.stuffed() });
    } else if (e.k === "ground") {
      // the punches rained down, spread over the beat (the HP move at its moment)
      const n = e.n ?? 1;
      for (let k = 0; k < n; k++) cues.push({ at: e.start + 250 + Math.round((k * (e.d - 500)) / n), name: `ground:${k + 1}`, play: () => sfx.hit(0.45) });
    } else if (e.k === "pin") {
      // the referee's palm on each number (the third, the fight's end, is the pin cue below)
      for (let n = 1; n <= Math.min(e.count, 2); n++) cues.push({ at: e.start + PIN_COUNT.firstMs + (n - 1) * PIN_COUNT.stepMs, name: `pin-count:${n}`, play: () => sfx.pinSlap(n) });
      if (e.count < 3) cues.push({ at: e.hit, name: "kick-out", play: () => sfx.kickOut(e.count === 2) });
    } else if (e.k === "down") {
      for (let n = 0; n < e.count; n++) cues.push({ at: e.start + DOWN_COUNT.firstMs + n * DOWN_COUNT.stepMs, name: `count:${n + 1}`, play: () => sfx.count(n + 1, false) });
      cues.push({ at: e.end - DOWN_COUNT.riseMs, name: "rise", play: () => sfx.rise() });
    } else if (e.k === "clinch" && e.d >= BOO_MS) {
      cues.push({ at: e.start + 500, name: "boo", play: () => sfx.boo((e.d - 500) / 1000) });
    } else if (e.k === "taunt") {
      cues.push({ at: e.start, name: "taunt", play: () => sfx.taunt() });
    }
  }
  const S = p.koStart;
  let stingAt: number;
  if (p.end.how === "ko") {
    cues.push({ at: p.koHit, name: "ko", play: () => sfx.ko() });
    for (let n = 0; n < 10; n++) cues.push({ at: S + 300 + n * 330, name: `ko-count:${n + 1}`, play: () => sfx.count(n + 1, true) });
    cues.push({ at: S + FIGHT_V3.ko.countMs + FIGHT_V3.ko.replayMs, name: "celebrate", play: () => sfx.celebrate() });
    stingAt = S + FIGHT_V3.ko.countMs - 200;
  } else if (p.end.how === "pin") {
    cues.push({ at: p.koHit, name: "pin", play: () => sfx.pinFall() });
    cues.push({ at: S + FIGHT_V3.pin.bellMs + FIGHT_V3.pin.replayMs, name: "celebrate", play: () => sfx.celebrate() });
    stingAt = S + 2100;
  } else {
    const D = FIGHT_V3.decision;
    cues.push({ at: S + D.cardsAt, name: "drumroll", play: () => sfx.drumroll((D.raiseAt - D.cardsAt) / 1000) });
    p.cardAt.forEach((at, k) => cues.push({ at, name: `card:${k + 1}`, play: () => sfx.cardThud() }));
    cues.push({ at: p.koHit, name: "raise", play: () => sfx.handRaise() });
    cues.push({ at: S + D.celebrateAt + 1200, name: "celebrate", play: () => sfx.celebrate() });
    stingAt = p.koHit + 500;
  }
  // a spectator with no bet (won === null) gets the crowd, not a win or lose sting
  if (won !== null) cues.push({ at: stingAt, name: won ? "win" : "lose", play: () => (won ? sfx.win(true) : sfx.lose()) });
  return cues;
}

/** v3 decision: the crowd bed's level under the judges (the cards and the suspense: the room holds its breath) */
const HUSH = 0.45;
/** the crowd's level at show ms `now`: its mood, hushed under a v3 decision's cards and suspense */
function hushed(p: FightPlan, now: number, energy: number): number {
  if (!p.v3 || p.end.how !== "decision") return energy;
  const from = p.koStart + FIGHT_V3.decision.cardsAt;
  if (now < from - 600 || now >= p.koHit) return energy;
  // eased in over 0.6 s before the cards, held, and let go at the raise (when the mood erupts)
  const x = Math.min(1, (now - (from - 600)) / 600);
  return energy * (1 - (1 - HUSH) * x);
}

const dist: number[] = [];

export function raceCues(script: AnyScript, won: boolean | null): Cue[] {
  if (script.kind !== "race") return [];
  const plan = planOf(script);
  const winAt = plan.cross[script.order[0]];
  const cues: Cue[] = [{ at: plan.runStart, name: "off", play: () => sfx.raceStart() }];
  // the race caller: phrases with short breaths between, rising in pitch as the field comes home
  for (let t = plan.runStart + 1400; t < winAt - 1200; ) {
    distancesAt(script, t, dist);
    const lead = Math.max(...dist.slice(0, script.splits.length));
    const x = Math.max(0, Math.min(1, lead / (LAPS * LAP)));
    const tension = x * x;
    cues.push({ at: t, name: `caller:${tension.toFixed(2)}`, play: () => sfx.caller(tension) });
    // a phrase of 14 → 7 syllables at ~4.5 a second, and a breath
    t += (14 - 7 * tension) * 210 + 450;
  }
  // the pack speeds up into the final stretch
  cues.push({ at: plan.runStart + (winAt - plan.runStart) * 0.75, name: "hooves:fast", play: () => sfx.hooves(1.4) });
  cues.push({ at: winAt, name: "finish", play: () => sfx.finish() });
  // a photo (molandak/photo.ts): your win or loss sounds once the judge has called it, not on the line
  const call = photoPlanOf(script)?.resolve;
  if (won !== null) cues.push({ at: call !== undefined ? Math.max(winAt + 600, call + 150) : winAt + 600, name: won ? "win" : "lose", play: () => (won ? sfx.win(true) : sfx.lose()) });
  return cues;
}

/** a cue that's this late when it's added (your bets arrived after it) is left out rather than played out of place */
const ADD_LATE_MS = 600;

/** a running conductor: call it to stop; `setWon` changes the win/lose sting still to come (your bets arrived mid-show) */
export type Conducting = (() => void) & { setWon: (won: boolean | null) => void };

/**
 * Start sounding the current round; returns a stop function. Before the show clock reaches 0 (a
 * start a moment in the future) it waits; it stops for good once the show is over or taken off.
 * `walkedOut`: the ring announcer already called the fighters in during the walk-outs (Chog Fight's
 * pre-show), so the show doesn't call them again.
 */
export function conduct(game: ArenaGameId, script: AnyScript, won: boolean | null, walkedOut = false): Conducting {
  sfx.venue(game);
  const cuesFor = (w: boolean | null) => (script.kind === "race" ? raceCues(script, w) : fightCues(script, game, w));
  const cues = cuesFor(won).filter((c) => !(walkedOut && c.name === "walkout")).sort((a, b) => a.at - b.at);
  let result = won;
  const end = showDuration(script);
  const plan = script.kind === "fight" ? fightPlan(fightOf(script)!) : null;
  const mood = newMood();
  let next = 0;
  let last = -1;
  let lastSkipped = 0;
  let lastMood = -Infinity;
  let raf = 0;
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    if (!arenaShow.get().round) return stop();
    const now = arenaShow.elapsed();
    // the show starts a moment from now: wait for it (the cues and the crowd follow from 0)
    if (now < 0) {
      raf = requestAnimationFrame(tick);
      return;
    }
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
        logCue(c.name, c.at);
      } catch {}
    }
    last = now;
    if (now >= end) return stop();
    // the crowd's level follows its mood (also for a viewer who turned the sound on late)
    if (now - lastMood >= 100 || now < lastMood) {
      lastMood = now;
      if (plan) fightMood(plan, now, mood);
      else if (script.kind === "race") raceMood(script, now, mood);
      sfx.mood(plan ? hushed(plan, now, mood.energy) : mood.energy);
    }
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    sfx.end();
  };
  const setWon = (w: boolean | null) => {
    if (stopped || w === result) return;
    result = w;
    // swap the sting still to come (the one already played stays played)
    for (let k = cues.length - 1; k >= next; k--) if (cues[k].name === "win" || cues[k].name === "lose") cues.splice(k, 1);
    const sting = w === null ? undefined : cuesFor(w).find((c) => c.name === "win" || c.name === "lose");
    const at = Math.max(0, arenaShow.elapsed());
    if (!sting || sting.at < at - ADD_LATE_MS || cues.slice(0, next).some((c) => c.name === "win" || c.name === "lose")) return;
    let k = next;
    while (k < cues.length && cues[k].at <= sting.at) k++;
    cues.splice(k, 0, sting);
  };
  raf = requestAnimationFrame(tick);
  return Object.assign(stop, { setWon });
}
