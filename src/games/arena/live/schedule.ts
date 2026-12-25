/**
 * The live arena's clock, its betting limits and its house crowd. Pure and isomorphic (server,
 * browser, the sim), no I/O.
 *
 * Three live games, each with its own round every cycle (6 minutes since LIVE.rests, 5 before it),
 * staggered so their shows follow one another: Chog Fight's bell at 0:00 of the cycle (≤ 123.2 s),
 * the Molandak Derby's gates at 2:12.5 (≤ 78.3 s), Moncock Fight's bell at 3:40.5 (≤ 130.2 s), about
 * nine seconds between the longest shows. A game whose times changed keeps them by era (ERAS below:
 * earlier rounds keep the times they had). Each game's betting opens 10–15 s after its own show ends
 * (the result stays up that long), so at most one show is on at a time and, while it runs, the other
 * two games are both taking bets (bar a short handover: Chog reopens a few seconds into the Derby's
 * show, Moncock into Chog's). No scheduler to fail: any server or browser derives every round from
 * the clock.
 *
 *   openAt ─── betting (betMs) ─── lockAt ─── the show ─── result (~15 s) ─── closeAt = the game's next openAt
 *
 * Fairness: a round's server seed is HMAC(secret, "<tag>:<game>:<slot>") (server only). Its sha256
 * is public from the moment the round opens and fixes the lineup and odds (liveLineup: the game's
 * engine.lineupFor, or engine.lineupForDerbyV4 for a v4 Derby round). The winner and the show use
 * the same commit–reveal as solo rounds (fair.winnerFor / scriptFor) with a public client seed
 * "live-<game>-<slot>" and nonce = slot; the seed is revealed at the lock, when betting has closed,
 * so anyone can re-check the round with fair.verifyRound: give it the round's `slot` (or just its
 * live client seed and nonce, which it recognises) and it derives the round's own lineup and the
 * payout rule of its lock time.
 */
import { BET_STEPS, DERBY_FIELD5, type ArenaGameId } from "../config";
import { lineupFor, lineupForDerbyV4, type Lineup } from "../engine";

export const LIVE_GAMES = ["chog-fight", "molandak-race", "moncock-fight"] as const satisfies readonly ArenaGameId[];
export type LiveGame = (typeof LIVE_GAMES)[number];

export const LIVE = {
  /** each game runs a round this often */
  cycleMs: 300_000,
  /** each game's betting is open this long before its lock: the cycle less its longest show and ~15 s of result */
  betMs: { "chog-fight": 175_000, "molandak-race": 245_000, "moncock-fight": 175_000 } satisfies Record<LiveGame, number>,
  /** the server refuses a bet this close to the lock (network time); the UI closes earlier */
  serverGraceMs: 1_000,
  clientGraceMs: 3_000,
  /** cycle 0 starts here (UTC) */
  epoch: Date.UTC(2026, 11, 18, 0, 0, 0),
  /** where in the cycle each game's betting closes and its show starts */
  lockOffsetMs: { "chog-fight": 0, "molandak-race": 123_000, "moncock-fight": 176_000 } satisfies Record<LiveGame, number>,
  /**
   * the longest each game's show can run (a v2 fight is always 110.2 s; a Chog v3 fight 27–109.2 s,
   * by how and when it ends; a race is ≤ 39.8 s); the sim checks it. The window stays the same
   * for a short show: the next betting window opens on the fixed cycle either way.
   */
  showMaxMs: { "chog-fight": 110_200, "molandak-race": 40_000, "moncock-fight": 110_200 } satisfies Record<LiveGame, number>,
  /** domain separation for the round seed; bump if the derivation ever changes */
  tag: "simp-arena-live:v2",
  /**
   * Derby rounds locking from here on run the v3 race (varied shapes: the early leader can win);
   * earlier rounds re-derive the v2 race they were shown with. Fights are the same either way.
   */
  raceV3At: Date.UTC(2026, 11, 18, 18, 0, 0),
  /**
   * Derby v4, for Derby rounds from slot `derbyV4Slot` (the first whose v4 gates are at or after
   * `at`): 2–10 runners, the bigger track (a 1.5× longer race), a favourite that wins about 2–3
   * races in 5 (config.DERBY_V4). The longer show moves the Derby's gates to 1:54 of the cycle
   * (from 2:03), so it still ends before Moncock's bell at 2:56; its betting runs 232 s (opening
   * 6 s into Moncock's show, the result up ≥ 10 s).
   * Earlier rounds keep their own lineup, race and times. Never move `at` earlier than a deploy.
   * Set to 06:30 UTC on 2026-12-20, about 100 minutes after this was committed, so production
   * runs the new code well before the first v4 round opens.
   */
  derbyV4: { at: Date.UTC(2026, 11, 20, 6, 30, 0), lockOffsetMs: 114_000, betMs: 232_000, showMaxMs: 57_500 },
  /**
   * The weekly game board's round count (POINTS_CONFIG.gameWeek.minRounds, the rounds tie-break):
   * a live round locking at or after this moment counts for a wallet once, at settlement, and only
   * if one of its stakes ran to the result (won or lost). A round whose stakes were all cancelled,
   * voided or refunded counts nothing, so bet-then-cancel can't reach the minimum at zero risk.
   * Earlier rounds were counted by their stake-0 debit, as before (so none counts twice). Set to
   * 13:15 UTC on 2026-12-20 (v0.5.0), about an hour after the deploy that shipped it: the deploy must land
   * before it (a round's debits run on the new code); move it later if a deploy slips, never earlier
   * than a deploy. Same moment as config.EXACT_PAYOUT_AT.
   */
  roundsCountAt: Date.UTC(2026, 11, 20, 13, 15, 0),
  /**
   * Chog Fight v3 (script version 5: KO, pin or decision; 24 s rounds, 5–8 s breaks; CHOG_V3 in
   * config.ts), for Chog rounds locking at or after `at` (slot `chogV3Slot`); earlier Chog rounds
   * re-derive the v2 fight they were shown with, and Moncock keeps v2 for good. The show still
   * fits showMaxMs["chog-fight"] (at most 109.2 s). Set to 13:15 UTC on 2026-12-20 (v0.5.0, a Chog
   * lock), about an hour after the deploy that shipped it, with the payout and round-count switches;
   * never earlier than a deploy (a round's show must be derived by the code that shows it), and never
   * moved once a v5 round has aired.
   */
  chogV3: { at: Date.UTC(2026, 11, 20, 13, 15, 0) },
  /**
   * The Derby's five-runner floor, for Derby rounds from slot `derbyField5Slot` (the first whose
   * gates are at or after `at`): every race fields 5–10 runners (config.DERBY_FIELD5), where v4
   * drew 2–10 and about one race in four had only 2–4. The race, odds and stable stay v4's; earlier
   * rounds keep their own field (pinned in derby-field5.test.ts). Set to 15:00 UTC on 2026-12-20
   * (v0.5.1), about an hour after the deploy that ships it. Never earlier than a deploy: a round's
   * lineup is on screen from its open, 232 s before its gates. Never moved once a 5+ race has aired.
   */
  derbyField5: { at: Date.UTC(2026, 11, 20, 15, 0, 0) },
  /**
   * Chog Fight v6 (script version 6: each fighter's specialty shapes how it fights and how the
   * winner wins, top-rope flying moves; config.CHOG_V6), for Chog rounds locking at or after `at`
   * (slot `chogV6Slot`); earlier Chog rounds re-derive the v3 (version 5) or v2 fight they were
   * shown with, and Moncock keeps v2 for good. Who wins is the same rule as ever (the lineup's
   * weights). The show still fits showMaxMs["chog-fight"] (at most 109.2 s, as v5).
   * 21:30 UTC 2026-12-20 (slot 834), a Chog lock set at the v0.6.0 deploy with about two hours'
   * margin (the release merges before 20:30 UTC). Never earlier than the deploy that ships v6 (a
   * round's show must be derived by the code that shows it), never earlier than chogV3.at, and never
   * moved once a v6 round has aired: live/__tests__/derby-field5.test.ts pins it.
   */
  chogV6: { at: Date.UTC(2026, 11, 20, 21, 30, 0) },
  /**
   * Chog Fight v7 (script version 7: v6's fight with three judges who each score a decision on
   * their own, config.CHOG_V7), for Chog rounds locking at or after `at` (slot `chogV7Slot`);
   * earlier Chog rounds keep the version they were shown with. Who wins, how and when are v6's to
   * the byte: only a decision's cards differ. 14:30 UTC 2026-12-23, over an hour after v0.7.6's
   * deploy (it must be live by 14:15). The same rules as chogV6.at: never earlier than the
   * deploy that ships it, never moved once a v7 round has aired (pinned in derby-field5.test.ts).
   */
  chogV7: { at: Date.UTC(2026, 11, 23, 14, 30, 0) },
  /**
   * The boost's second chance (live/boost.ts BOOST_BACK), for the two fights' rounds locking at or
   * after `at`: a boosted winner's boosts are paid back, and a boosted loser gives one random roll
   * of at most 5% to be paid as if it had won. Earlier rounds keep the old rule (a boost is spent,
   * nothing else). The roll has its own secret seed per round (`boostTag`), never the fight's:
   * the fight's seed is public from the bell, while boosts are still on sale.
   */
  boostBackAt: Date.UTC(2026, 11, 23, 14, 30, 0),
  /**
   * Derby v5 (script version 8, config.DERBY_V5): the oval is 1.5 × as long and the race runs 72 s
   * (from 49.5), so the runners keep v4's pace. Lineup, field, odds and the winner's draw stay v4's. Two fights (≤ 110.2 s each)
   * and this race fill the five minutes, so the timetable moves with it, both games from the same
   * cycle (`derbyV5Slot`): the Derby's gates to 1:50.5 and Moncock's bell to 3:09 (its fight
   * and its rules don't change). That leaves 0.3 s after Chog's longest show, 0.2 s after the
   * Derby's and 0.8 s after Moncock's (nearly every show is shorter than its longest); every result is up ≥ 10 s in its own tab.
   * `at` is the start of a cycle (Chog's bell). Never earlier than the deploy that ships v5 (a
   * round's times and show must be derived by the code that shows it), and never moved once a v5
   * race has aired (pinned in derby-field5.test.ts).
   */
  derbyV5: {
    at: Date.UTC(2026, 11, 24, 9, 30, 0),
    "molandak-race": { lockOffsetMs: 110_500, betMs: 211_000, showMaxMs: 78_300 },
    "moncock-fight": { lockOffsetMs: 189_000, betMs: 179_000, showMaxMs: 110_200 },
  },
  /**
   * The longer rests (config.FIGHT_RESTS; script versions 9, Chog, and 10, Moncock) and the longer
   * cycle that makes room for them. From `at`, the start of a five-minute cycle (its slot is
   * `restsSlot`), a cycle lasts `cycleMs` (6 minutes): slot k's cycle starts at
   * `at + (k - restsSlot) × cycleMs`; every earlier round keeps its time. Winners, moves, odds and
   * the Derby's race don't change. The longest shows (Chog 3.2 + 72 + 2 × 15 + 18 = 123.2 s, the
   * Derby 78.3, Moncock 110.2 - 8 + 2 × 14 = 130.2) leave nine seconds or more between two shows, and a result is up
   * ≥ 10 s in its own tab. `firstBetMs`: the first round of the era opens later, once the last
   * five-minute round has shown its result. Never earlier than the deploy that ships it, and never
   * moved once its first round has opened (pinned in derby-field5.test.ts).
   */
  rests: {
    at: Date.UTC(2026, 11, 24, 14, 0, 0),
    cycleMs: 360_000,
    "chog-fight": { lockOffsetMs: 0, betMs: 221_000, firstBetMs: 175_000, showMaxMs: 123_200 },
    "molandak-race": { lockOffsetMs: 132_500, betMs: 266_000, firstBetMs: 230_000, showMaxMs: 78_300 },
    "moncock-fight": { lockOffsetMs: 220_500, betMs: 214_000, firstBetMs: 206_000, showMaxMs: 130_200 },
  },
  boostTag: "simp-arena-boost:v1",
} as const;

/**
 * DEV ONLY: the Chog v3 cutover moved by NEXT_PUBLIC_CHOG_V3_AT (ms since 1970, or an ISO date such
 * as 2026-12-20T09:00:00Z), to try v3 on `next dev` before the real cutover (set it in .env.local
 * and restart the dev server). Read only when NODE_ENV is "development": a production build
 * (`next build`/`next start`, every Vercel deploy, previews included), the tests ("test") and a
 * bare script (unset) always get the real `at`. Next.js inlines both variables into the server and
 * the browser bundles alike, so both derive the same version.
 */
export function chogV3AtFrom(env: { NODE_ENV?: string; NEXT_PUBLIC_CHOG_V3_AT?: string }, at: number = LIVE.chogV3.at): number {
  if (env.NODE_ENV !== "development") return at;
  const raw = env.NEXT_PUBLIC_CHOG_V3_AT?.trim();
  if (!raw) return at;
  const ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(ms) ? ms : at;
}
/**
 * DEV ONLY: the Chog v6 cutover moved by NEXT_PUBLIC_CHOG_V6_AT (ms since 1970, or an ISO date), to
 * try v6 on `next dev` before the real cutover; the same rules as chogV3AtFrom (read only when
 * NODE_ENV is "development": a production build, the tests and a bare script get the real `at`).
 * On a dev server the v6 cutover may come before the v3 one: v6 wins from its own slot on.
 */
export function chogV6AtFrom(env: { NODE_ENV?: string; NEXT_PUBLIC_CHOG_V6_AT?: string }, at: number = LIVE.chogV6.at): number {
  if (env.NODE_ENV !== "development") return at;
  const raw = env.NEXT_PUBLIC_CHOG_V6_AT?.trim();
  if (!raw) return at;
  const ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return Number.isFinite(ms) ? ms : at;
}
/** DEV ONLY: the Chog v7 cutover moved by NEXT_PUBLIC_CHOG_V7_AT, by the same rules as chogV6AtFrom */
export function chogV7AtFrom(env: { NODE_ENV?: string; NEXT_PUBLIC_CHOG_V7_AT?: string }, at: number = LIVE.chogV7.at): number {
  return chogV6AtFrom({ NODE_ENV: env.NODE_ENV, NEXT_PUBLIC_CHOG_V6_AT: env.NEXT_PUBLIC_CHOG_V7_AT }, at);
}
/** DEV ONLY: the boost-back switch moved by NEXT_PUBLIC_BOOST_BACK_AT, by the same rules */
export function boostBackAtFrom(env: { NODE_ENV?: string; NEXT_PUBLIC_BOOST_BACK_AT?: string }, at: number = LIVE.boostBackAt): number {
  return chogV6AtFrom({ NODE_ENV: env.NODE_ENV, NEXT_PUBLIC_CHOG_V6_AT: env.NEXT_PUBLIC_BOOST_BACK_AT }, at);
}
/** DEV ONLY: the Derby v5 cutover moved by NEXT_PUBLIC_DERBY_V5_AT, by the same rules (a time inside a cycle counts from the next one) */
export function derbyV5AtFrom(env: { NODE_ENV?: string; NEXT_PUBLIC_DERBY_V5_AT?: string }, at: number = LIVE.derbyV5.at): number {
  return chogV6AtFrom({ NODE_ENV: env.NODE_ENV, NEXT_PUBLIC_CHOG_V6_AT: env.NEXT_PUBLIC_DERBY_V5_AT }, at);
}
/** DEV ONLY: the longer rests' cutover moved by NEXT_PUBLIC_RESTS_AT, by the same rules (a time inside a cycle counts from the next one) */
export function restsAtFrom(env: { NODE_ENV?: string; NEXT_PUBLIC_RESTS_AT?: string }, at: number = LIVE.rests.at): number {
  return chogV6AtFrom({ NODE_ENV: env.NODE_ENV, NEXT_PUBLIC_CHOG_V6_AT: env.NEXT_PUBLIC_RESTS_AT }, at);
}
/** the env as built (each name written out in full, so Next.js inlines it; `process` may not exist outside Next) */
function builtEnv(): { NODE_ENV?: string; NEXT_PUBLIC_CHOG_V3_AT?: string; NEXT_PUBLIC_CHOG_V6_AT?: string; NEXT_PUBLIC_CHOG_V7_AT?: string; NEXT_PUBLIC_BOOST_BACK_AT?: string; NEXT_PUBLIC_DERBY_V5_AT?: string; NEXT_PUBLIC_RESTS_AT?: string } {
  try {
    return { NODE_ENV: process.env.NODE_ENV, NEXT_PUBLIC_CHOG_V3_AT: process.env.NEXT_PUBLIC_CHOG_V3_AT, NEXT_PUBLIC_CHOG_V6_AT: process.env.NEXT_PUBLIC_CHOG_V6_AT, NEXT_PUBLIC_CHOG_V7_AT: process.env.NEXT_PUBLIC_CHOG_V7_AT, NEXT_PUBLIC_BOOST_BACK_AT: process.env.NEXT_PUBLIC_BOOST_BACK_AT, NEXT_PUBLIC_DERBY_V5_AT: process.env.NEXT_PUBLIC_DERBY_V5_AT, NEXT_PUBLIC_RESTS_AT: process.env.NEXT_PUBLIC_RESTS_AT };
  } catch {
    return {};
  }
}

/**
 * Betting on a live round (all three games): up to `maxPicks` different contestants, each topped up
 * as often as you like until betting closes (each top-up a bet step, `maxPerPick` points per
 * contestant in all, `maxStakes` stakes a round in all). Any stake can be cancelled for
 * `cancelMs` after it's placed, but never in the last stretch: the button goes `cancelCutoffMs`
 * before the lock (3 s before the page stops taking bets); the server takes a cancel until
 * `serverCancelCutoffMs` before the lock and up to `cancelGraceMs` after the 5 s (network).
 */
export const LIVE_BETS = {
  maxPicks: 3,
  maxPerPick: 5_000,
  maxStakes: 20,
  cancelMs: 5_000,
  cancelCutoffMs: 6_000,
  serverCancelCutoffMs: 5_000,
  cancelGraceMs: 1_500,
  /** one wallet's bet requests on a round run one at a time (a short lock; a stuck one expires) */
  lockSec: 10,
  /**
   * a request stops writing (and asking the ledger) once it has held that lock this long, well
   * inside lockSec; its writes are also fenced by the lock in the store, and the bet and cancel
   * routes are killed at maxDuration (8 s): no stake write can land after the request lost the lock
   */
  lockBudgetMs: 6_000,
} as const;

/** the first Derby round on the v4 rules */
export const derbyV4Slot = Math.ceil((LIVE.derbyV4.at - LIVE.epoch - LIVE.derbyV4.lockOffsetMs) / LIVE.cycleMs);
/** a Derby round on the v4 rules (lineup, race and times) */
export const isDerbyV4 = (game: string, slot: number) => game === "molandak-race" && slot >= derbyV4Slot;
/** the first Derby round with the five-runner floor (LIVE.derbyField5): its gates are the first at or after `at` */
export const derbyField5Slot = Math.ceil((LIVE.derbyField5.at - LIVE.epoch - LIVE.derbyV4.lockOffsetMs) / LIVE.cycleMs);
/** the first cycle of a v5 cutover at `at`: its Derby round is the first v5 race, its Moncock round the first on the new times */
export const derbyV5SlotFor = (at: number): number => Math.ceil((at - LIVE.epoch) / LIVE.cycleMs);
/** (= derbyV5SlotFor(LIVE.derbyV5.at), unless a dev build moved it) */
export const derbyV5Slot = derbyV5SlotFor(derbyV5AtFrom(builtEnv()));
/** a Derby round on the v5 oval (script version 8) */
export const isDerbyV5 = (game: string, slot: number, from: number = derbyV5Slot) => game === "molandak-race" && slot >= from;

/** the first cycle of a `rests` cutover at `at` (counted in the five-minute cycles before it) */
export const restsSlotFor = (at: number): number => Math.ceil((at - LIVE.epoch) / LIVE.cycleMs);
/** (= restsSlotFor(LIVE.rests.at), unless a dev build moved it) */
export const restsSlot = restsSlotFor(restsAtFrom(builtEnv()));

/** when a slot's cycle starts, and how long it is: every game's round k is in cycle k */
export const cycleMsOf = (slot: number): number => (slot >= restsSlot ? LIVE.rests.cycleMs : LIVE.cycleMs);
export const cycleStart = (slot: number): number =>
  LIVE.epoch + Math.min(slot, restsSlot) * LIVE.cycleMs + Math.max(0, slot - restsSlot) * LIVE.rests.cycleMs;
/** the cycle (its slot number) that `t` falls in */
export function cycleAt(t: number): number {
  const k = Math.floor((t - LIVE.epoch) / LIVE.cycleMs);
  return k < restsSlot ? k : restsSlot + Math.floor((t - cycleStart(restsSlot)) / LIVE.rests.cycleMs);
}

/** a game's times, by era: where in the cycle its betting closes, how long it was open, and its longest show */
export type Era = { /** its first round */ from: number; lockOffsetMs: number; betMs: number; showMaxMs: number };
/** the longer rests' eras: the first round, whose betting opens later, and the rest */
const rested = (g: LiveGame): Era[] => {
  const { lockOffsetMs, betMs, firstBetMs, showMaxMs } = LIVE.rests[g];
  return [{ from: restsSlot + 1, lockOffsetMs, betMs, showMaxMs }, { from: restsSlot, lockOffsetMs, betMs: firstBetMs, showMaxMs }];
};
const first = (g: LiveGame): Era => ({ from: -Infinity, lockOffsetMs: LIVE.lockOffsetMs[g], betMs: LIVE.betMs[g], showMaxMs: LIVE.showMaxMs[g] });
/** newest first */
export const ERAS: Readonly<Record<LiveGame, readonly Era[]>> = {
  "chog-fight": [...rested("chog-fight"), first("chog-fight")],
  "molandak-race": [...rested("molandak-race"), { from: derbyV5Slot, ...LIVE.derbyV5["molandak-race"] }, { from: derbyV4Slot, lockOffsetMs: LIVE.derbyV4.lockOffsetMs, betMs: LIVE.derbyV4.betMs, showMaxMs: LIVE.derbyV4.showMaxMs }, first("molandak-race")],
  "moncock-fight": [...rested("moncock-fight"), { from: derbyV5Slot, ...LIVE.derbyV5["moncock-fight"] }, first("moncock-fight")],
};
const eraOf = (game: LiveGame, slot: number): Era => ERAS[game].find((e) => slot >= e.from) ?? first(game);
export const lockOffsetOf = (game: LiveGame, slot: number): number => eraOf(game, slot).lockOffsetMs;
export const betMsOf = (game: LiveGame, slot: number): number => eraOf(game, slot).betMs;
export const showMaxOf = (game: LiveGame, slot: number): number => eraOf(game, slot).showMaxMs;

/** the first Chog round (by lock time) of a v3 cutover at `at` */
export const chogV3SlotFor = (at: number): number => Math.ceil((at - LIVE.epoch - LIVE.lockOffsetMs["chog-fight"]) / LIVE.cycleMs);
/** the first Chog round on v3 (= chogV3SlotFor(LIVE.chogV3.at), unless a dev build moved it) */
export const chogV3Slot = chogV3SlotFor(chogV3AtFrom(builtEnv()));
/** a Chog round on v3 (script version 5) */
export const isChogV3 = (game: string, slot: number, from: number = chogV3Slot) => game === "chog-fight" && slot >= from;

/** the first Chog round (by lock time) of a v6 cutover at `at` (Chog's lock offset, as v3's) */
export const chogV6SlotFor = (at: number): number => chogV3SlotFor(at);
/** the first Chog round on v6 (= chogV6SlotFor(LIVE.chogV6.at), unless a dev build moved it) */
export const chogV6Slot = chogV6SlotFor(chogV6AtFrom(builtEnv()));
/** a Chog round with specialties: v6, or v7 after it */
export const isChogV6 = (game: string, slot: number, from: number = chogV6Slot) => game === "chog-fight" && slot >= from;

/** when boosts start paying back (= LIVE.boostBackAt, unless a dev build moved it) */
export const boostBackAt = boostBackAtFrom(builtEnv());

/** the first Chog round (by lock time) of a v7 cutover at `at` */
export const chogV7SlotFor = (at: number): number => chogV3SlotFor(at);
/** the first Chog round on v7 (= chogV7SlotFor(LIVE.chogV7.at), unless a dev build moved it) */
export const chogV7Slot = chogV7SlotFor(chogV7AtFrom(builtEnv()));

/**
 * the show generator version for a round (fair.scriptFor's `version`): Chog v7 is 7 (from
 * `chogV7From`, its cutover slot), Chog v6 is 6 (from
 * `chogV6From`, its cutover slot), Chog v3 is 5 (from `chogFrom`, its cutover slot). Pass
 * chogV3SlotFor(LIVE.chogV3.at) and chogV6SlotFor(LIVE.chogV6.at) to ignore a dev override, or
 * Infinity as `chogV6From` for the rule before v6. A Derby v5 race is 8 (from `derbyV5From`). The
 * longer rests (from `restsFrom`): Chog is 9, Moncock 10.
 */
export const liveScriptVersion = (game: LiveGame, slot: number, chogFrom: number = chogV3Slot, chogV6From: number = chogV6Slot, chogV7From: number = chogV7Slot, derbyV5From: number = derbyV5Slot, restsFrom: number = restsSlot): 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 =>
  slot >= restsFrom && game !== "molandak-race" ? (game === "chog-fight" ? 9 : 10) : game === "chog-fight" && slot >= chogV7From ? 7 : isChogV6(game, slot, chogV6From) ? 6 : isChogV3(game, slot, chogFrom) ? 5 : game !== "molandak-race" ? 3 : isDerbyV5(game, slot, derbyV5From) ? 8 : isDerbyV4(game, slot) ? 4 : slotInfo(game, slot).lockAt < LIVE.raceV3At ? 2 : 3;

/** a live round's lineup and odds, from its public commitment (v4 Derby rounds draw theirs from the v4 stable) */
export const liveLineup = (game: LiveGame, slot: number, hash: string): Lineup =>
  !isDerbyV4(game, slot)
    ? lineupFor(game, hash)
    : slot >= derbyField5Slot
      ? lineupForDerbyV4(hash, DERBY_FIELD5.fieldOdds, DERBY_FIELD5.minField)
      : lineupForDerbyV4(hash);

export const isLiveGame = (g: unknown): g is LiveGame => typeof g === "string" && (LIVE_GAMES as readonly string[]).includes(g);

export type SlotInfo = {
  game: LiveGame;
  /** the game's round number (each game counts its own) */
  slot: number;
  openAt: number;
  lockAt: number;
  /** the game's next round opens (this round's result shows until then) */
  closeAt: number;
};

/** the game's round that is open (betting, showing or showing its result) at `now`: the latest one whose betting has opened */
export function slotAt(game: LiveGame, now: number): number {
  let before = Infinity;
  for (const e of ERAS[game]) {
    const k = Math.min(cycleAt(now - e.lockOffsetMs + e.betMs), before - 1);
    if (k >= e.from) return k;
    before = e.from;
  }
  throw new Error("no era holds this round");
}

const openOf = (game: LiveGame, slot: number) => cycleStart(slot) + lockOffsetOf(game, slot) - betMsOf(game, slot);

export function slotInfo(game: LiveGame, slot: number): SlotInfo {
  const lockAt = cycleStart(slot) + lockOffsetOf(game, slot);
  const openAt = lockAt - betMsOf(game, slot);
  // the result shows until the game's next round opens (one cycle later, bar a handover between eras)
  return { game, slot, openAt, lockAt, closeAt: openOf(game, slot + 1) };
}

export const liveClientSeed = (game: LiveGame, slot: number) => `live-${game}-${slot}`;
export const liveRoundId = (game: LiveGame, slot: number) => `live-${game}-${slot}`;
/** a round's name in storage and in-memory maps */
export const roundKey = (game: LiveGame, slot: number) => `${game}:${slot}`;

export type LivePhase = "betting" | "showing" | "result";
/** the phase at `now` for a round whose show lasts `showMs` (unknown before the reveal: the game's longest is assumed) */
export function phaseAt(info: SlotInfo, now: number, showMs?: number): LivePhase {
  if (now < info.lockAt) return "betting";
  if (now < info.lockAt + (showMs ?? showMaxOf(info.game, info.slot))) return "showing";
  return "result";
}

/** every game's current round at `now` */
export const roundsAt = (now: number): SlotInfo[] => LIVE_GAMES.map((g) => slotInfo(g, slotAt(g, now)));

/** the next `n` show starts (locks) after `now`, across the three games */
export function upcomingLocks(now: number, n: number): SlotInfo[] {
  const out: SlotInfo[] = [];
  for (const g of LIVE_GAMES) {
    let k = slotAt(g, now);
    for (let i = 0; i < n + 1; i++, k++) {
      const info = slotInfo(g, k);
      if (info.lockAt > now) out.push(info);
    }
  }
  return out.sort((a, b) => a.lockAt - b.lockAt).slice(0, n);
}

/**
 * The game on stage for someone following the action: the latest show to start (its result stays
 * up until the next show's bell).
 */
export function onStage(now: number): LiveGame {
  let best: SlotInfo | null = null;
  for (const g of LIVE_GAMES) {
    let info = slotInfo(g, slotAt(g, now));
    if (info.lockAt > now) info = slotInfo(g, info.slot - 1);
    if (!best || info.lockAt > best.lockAt) best = info;
  }
  return best!.game;
}

/**
 * What to put on screen first: the show that's on; between shows, the one that starts next (it's
 * taking bets now).
 */
export function featuredGame(now: number): LiveGame {
  const rs = roundsAt(now);
  const on = rs.find((r) => phaseAt(r, now) === "showing");
  if (on) return on.game;
  return upcomingLocks(now, 1)[0]?.game ?? LIVE_GAMES[0];
}

/** how long a round's betting runs, for its bots (an unknown game id: the shortest window) */
const botWindow = (g: string, slot?: number) =>
  isLiveGame(g) ? (slot === undefined ? Math.min(...ERAS[g].map((e) => e.betMs)) : betMsOf(g, slot)) : Math.min(...LIVE_GAMES.flatMap((x) => ERAS[x].map((e) => e.betMs)));

/* ── the house crowd ─────────────────────────────────────────────────────────────────────────
 * Simulated bettors so a quiet room still feels alive: 30–40 in most rounds, sometimes fewer or
 * more, about half with a one-word name (BOT_NAMES) and half with a made-up wallet-style one
 * (crowdName). They never touch SIMP Points (nothing is debited or
 * credited) and their bets are a pure function of the slot's public hash, so every viewer sees the
 * same ones arrive at the same moments. The data keeps them flagged (`bot`), and the room
 * tags them "House" and counts them apart: nobody should take them for real players or wallets.
 */

export type BotStyle = "safe" | "steady" | "degen" | "chalk" | "wild";
export type Bot = { id: string; name: string; style: BotStyle };
/** the solo tables' regulars (slot, roulette, 21: src/games/bots), unchanged */
export const BOTS: readonly Bot[] = [
  { id: "bot-penny", name: "penny", style: "safe" },
  { id: "bot-grinder", name: "grinder", style: "steady" },
  { id: "bot-yolo", name: "yolo", style: "degen" },
  { id: "bot-chalk", name: "chalk", style: "chalk" },
  { id: "bot-moonboy", name: "moonboy", style: "wild" },
];

/** the house crowd's names: one geeky word each */
export const BOT_NAMES = [
  "Kernel", "Regex", "Bitwise", "Nullptr", "Quark", "Hexcode", "Syntax", "Pixel", "Vector", "Glitch",
  "Cipher", "Daemon", "Lambda", "Photon", "Neutrino", "Byte", "Cache", "Socket", "Packet", "Router",
  "Segfault", "Overflow", "Compiler", "Debugger", "Parser", "Tokenizer", "Gigabyte", "Terabyte", "Megahertz", "Voxel",
  "Shader", "Raster", "Sprite", "Bitmap", "Codec", "Firmware", "Mainframe", "Terminal", "Console", "Sudo",
  "Grep", "Chmod", "Localhost", "Subnet", "Proxy", "Gateway", "Endpoint", "Webhook", "Payload", "Checksum",
  "Hashmap", "Bitshift", "Opcode", "Mutex", "Semaphore", "Deadlock", "Coroutine", "Closure", "Recursion", "Iterator",
  "Boolean", "Integer", "Modulo", "Matrix", "Tensor", "Fractal", "Mandelbrot", "Fibonacci", "Eigen", "Entropy",
  "Isotope", "Neutron", "Proton", "Electron", "Boson", "Gluon", "Muon", "Tachyon", "Quasar", "Pulsar",
  "Nebula", "Parsec", "Redshift", "Singularity", "Wormhole", "Antimatter", "Plasma", "Ion", "Catalyst", "Polymer",
  "Enzyme", "Genome", "Helix", "Synapse", "Axon", "Cortex", "Neuron", "Dopamine", "Qubit", "Quantum",
  "Transistor", "Capacitor", "Resistor", "Diode", "Solder", "Breadboard", "Oscilloscope", "Joystick", "Cartridge", "Arcade",
  "Respawn", "Speedrun", "Hitbox", "Manabar", "Lootbox", "Sidequest", "Critroll", "Dicebag", "Paladin", "Necromancer",
  "Wizardry", "Rogue", "Starship", "Warpdrive", "Hyperspace", "Cyborg", "Mecha", "Laserdisc", "Floppy", "Dialup",
  "Modem", "Pager", "Synthwave", "Chiptune", "Vaporwave", "Keycap", "Backspace", "Capslock", "Hotkey", "Macro",
  "Snippet", "Commit", "Rebase", "Merge", "Refactor", "Hotfix", "Patchnote", "Changelog", "Readme", "Semicolon",
  "Backtick", "Underscore", "Camelcase", "Asterisk", "Ampersand", "Octothorpe",
] as const;
/** the house crowd member with this number (0 … BOT_NAMES.length-1) */
export const botName = (i: number) => BOT_NAMES[i % BOT_NAMES.length];

/** of 1: how many bots go by a wallet-style name instead of a word */
export const BOT_ADDRESS_SHARE = 0.5;
/**
 * A made-up name in the short form a wallet has in the room ("0x3f9a…c41e"), from any source of numbers
 * 0 … 1. It is eight random digits, never a whole address, so there is nothing to look up or link to.
 * Wherever one is shown it must carry the "House" or "Bot" tag: it looks like a player without it.
 */
export const madeUpAddress = (r: () => number) => {
  const hex = () => Math.floor(r() * 65_536).toString(16).padStart(4, "0");
  return `0x${hex()}…${hex()}`;
};
/** what crowd member `id` goes by in the round with this public hash (its own numbers: the bets never move) */
export function crowdName(hash: string, id: number): string {
  const r = rng(parseInt(hash.slice(0, 8), 16) ^ Math.imul(id + 1, 0x85ebca6b) ^ 0x5f3759df);
  return r() < BOT_ADDRESS_SHARE ? madeUpAddress(r) : botName(id);
}

const BOT_STYLES: readonly BotStyle[] = ["safe", "steady", "degen", "chalk", "wild"];
/** how many of the crowd bet on a round: [out of 100, from, to] */
export const BOT_ROOMS = [
  [12, 22, 29],
  [73, 30, 40],
  [15, 41, 48],
] as const;
export const BOT_MIN = BOT_ROOMS[0][1];
export const BOT_MAX = BOT_ROOMS[BOT_ROOMS.length - 1][2];

export type BotBet = { bot: string; name: string; style: BotStyle; pick: number; stake: number; /** ms after the slot opens */ at: number };

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STAKES: Record<BotStyle, readonly number[]> = {
  safe: [10, 10, 25, 25, 50],
  steady: [50, 100, 100, 250],
  degen: [25, 50, 100, 1000, 2500],
  chalk: [100, 250, 250, 500],
  wild: [10, 50, 100, 250, 500],
};

/** the house crowd's bets on a round; `slot` sizes their betting window (its game's, by era) */
export function botBets(hash: string, lineup: Lineup, slot?: number): BotBet[] {
  const n = lineup.entrants.length;
  const byWeight = lineup.entrants.map((e, i) => ({ i, w: e.weight })).sort((a, b) => b.w - a.w);
  const top = rng(parseInt(hash.slice(56, 64), 16));
  // how many, and who (distinct names)
  let roll = Math.floor(top() * 100);
  let count: number = BOT_MIN;
  for (const [odds, from, to] of BOT_ROOMS) {
    if (roll < odds) {
      count = from + Math.floor(top() * (to - from + 1));
      break;
    }
    roll -= odds;
  }
  const who = new Set<number>();
  while (who.size < count) who.add(Math.floor(top() * BOT_NAMES.length));
  const window = botWindow(lineup.game, slot);
  const out: BotBet[] = [];
  [...who].forEach((id, k) => {
    const r = rng(parseInt(hash.slice((k % 7) * 8, (k % 7) * 8 + 8), 16) ^ Math.imul(id + 1, 0x9e3779b9));
    const style = BOT_STYLES[Math.floor(r() * BOT_STYLES.length)];
    let pick: number;
    if (style === "chalk" || style === "safe") pick = r() < 0.8 ? byWeight[0].i : byWeight[Math.min(1, n - 1)].i;
    else if (style === "degen") pick = r() < 0.7 ? byWeight[n - 1].i : byWeight[Math.floor(r() * n)].i;
    else if (style === "steady") {
      // in proportion to the chances
      let x = r() * lineup.total;
      pick = 0;
      for (let i = 0; i < n; i++)
        if ((x -= lineup.entrants[i].weight) < 0) {
          pick = i;
          break;
        }
    } else pick = Math.floor(r() * n);
    const choices = STAKES[style];
    const stake = choices[Math.floor(r() * choices.length)];
    if (!(BET_STEPS as readonly number[]).includes(stake)) throw new Error(`bot stake ${stake} is not a bet step`);
    out.push({ bot: `crowd-${id}`, name: crowdName(hash, id), style, pick, stake, at: Math.round(4_000 + r() * (window - 12_000)) });
  });
  return out.sort((a, b) => a.at - b.at);
}

/** short display name for a wallet */
export const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
