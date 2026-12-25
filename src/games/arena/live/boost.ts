/**
 * The fight "power boost": a bettor who already backs a fighter in the live round can spend extra
 * points, while that round's fight is on, to power the fighter up ON SCREEN for everyone watching
 * (an aura, bigger hit sparks, a crowd surge, a banner and a commentary call).
 *
 * A boost NEVER changes the fight: the winner and the whole script are fixed by the round's
 * commit–reveal seed before the bell (fair.ts), and nobody else's odds or payouts move.
 *
 * What it does for the wallet that bought it (rounds from LIVE.boostBackAt; owner, 2026-12-23):
 *  - the boosted fighter wins: every boost on it is paid back in full;
 *  - it loses: one random roll per wallet and round gives a second chance of 3 / 4 / 5% (1 / 2 / 3
 *    boosts on that fighter, BOOST_BACK.chance, never above 5%) that the wallet's stakes on it are
 *    paid as if it had won, and the boosts come back too. Otherwise the boosts are spent.
 * The roll can't come from the fight's seed: that one is public from the bell, while boosts are
 * still on sale. Each round has a second secret seed (LIVE.boostTag): its hash is public from the
 * round's open, the seed itself once the show is over, so anyone can redo the roll (boostRoll).
 *
 * It can't be farmed: a boost costs at least twice the wallet's stake on that fighter and the best
 * price is ×4.29, so on a loser a boost returns at most 5% × (4.29 + 6) − 95% × 6 < 0 stakes, and
 * on a winner exactly nothing. Rounds before LIVE.boostBackAt keep v0.6's rule: a boost is spent.
 *
 * Pure and client-safe: the server (live/core.ts) and the client (ui/useLiveArena.ts,
 * ui/BoostPanel.tsx) price, window and check a boost with these same functions.
 * Docs: docs/v0.6/boost.md.
 */
import { ARENA_GAMES, BET_STEPS } from "../config";
import { sha256Hex, toHex } from "../fair";
import { boostBackAt, liveRoundId, shortAddr, type LiveGame } from "./schedule";
import type { LiveBetRecord, LiveBettor, LiveBoost, LiveBoostRecord } from "./types";
import type { PublicName } from "@/lib/points/names";

export const BOOST = {
  /** the live games a boost exists for (the two fights; never the Derby) */
  games: ["chog-fight", "moncock-fight"] as const,
  /** cost = the higher of potShare × the round's real stakes (all wallets, bots excluded) … */
  potShare: 0.5,
  /** … and stakeMultiple × what this wallet already has on the fighter it boosts */
  stakeMultiple: 2,
  /** boosts one wallet can buy in one round (any fighters) */
  maxPerRound: 3,
  /** boosts close this long before the show ends (the power-up needs a few seconds to play) */
  closeBeforeEndMs: 5_000,
  /** how long one boost plays on stage */
  fxMs: 6_000,
  /** a boost first seen this soon after it was bought plays in sync with everyone (from its own moment) */
  syncMs: 1_500,
  /** a boost first seen later than this after it was bought (a reload mid-fight) doesn't play */
  staleMs: 15_000,
  /** a boost whose debit is still running is kept off the public list this long (the bet lock's
   *  budget, LIVE_BETS.lockBudgetMs: by then its request has either paid for it or deleted it) */
  pendingQuietMs: 6_000,
  /** while a fight with real bettors is on, the room re-reads the round this often (CDN-shared buckets) */
  pollMs: 6_000,
  /** the boosts hash lives a day (the fight is long over by then) */
  ttlSec: 60 * 60 * 24,
  /** said at the purchase step, as is (a round before LIVE.boostBackAt) */
  fairnessLine: "A boost powers up the show. It doesn't change the result: that was fixed by the fairness seed before the fight.",
  /** the same once boosts pay back */
  backLine: "Your fighter wins: the boost comes back in full. Loses: a random second chance, up to 5%, to be paid as if they won. The fight itself never changes.",
} as const;

/** how a boost pays back (rounds from LIVE.boostBackAt) */
export const BOOST_BACK = {
  /** the second chance on a losing fighter, by how many boosts the wallet bought on it */
  chance: [0, 0.03, 0.04, 0.05] as const,
  /** never above this, whatever the table says (owner: 5% or less) */
  maxChance: 0.05,
  /**
   * a boost counts only if the ledger took its debit within this long after boosts close. It must
   * stay under BOOST.closeBeforeEndMs: settlement, and the seed's reveal, start when the show ends,
   * and by then a boost is either paid for or handed back, whoever looks
   */
  lateMs: 4_000,
  /** the boosts hash of such a round lives as long as the round's stakes (settlement reads it) */
  ttlSec: 60 * 60 * 24 * 7,
} as const;

/** does this round's boost pay back? */
export const boostBackOn = (game: LiveGame, lockAt: number): boolean => isBoostGame(game) && lockAt >= boostBackAt;
/** the second chance `n` boosts on a losing fighter give */
export const boostChance = (n: number): number => Math.min(BOOST_BACK.maxChance, BOOST_BACK.chance[Math.max(0, Math.min(BOOST_BACK.chance.length - 1, Math.floor(n)))]);

/**
 * A wallet's roll on a round, 0 (included) to 1 (not): HMAC-SHA256(key = the round's boost seed,
 * msg = "<LIVE round id>:<address, lower case>"), its first 32 bits over 2^32. The second chance
 * comes in when it is under boostChance(boosts on the loser).
 */
export async function boostRoll(boostSeed: string, game: LiveGame, slot: number, addr: string): Promise<number> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(boostSeed), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(`${liveRoundId(game, slot)}:${addr.toLowerCase()}`)));
  return parseInt(toHex(sig.slice(0, 4)), 16) / 2 ** 32;
}
/** the boost seed's public commitment */
export const boostSealOf = (boostSeed: string): Promise<string> => sha256Hex(boostSeed);

export type BoostGame = (typeof BOOST.games)[number];
export const isBoostGame = (g: unknown): g is BoostGame => typeof g === "string" && (BOOST.games as readonly string[]).includes(g);

/** the corner a fighter is in: entrant 0 is RED, entrant 1 is BLUE */
export type Corner = "RED" | "BLUE";
export const cornerOf = (pick: number): Corner => (pick === 0 ? "RED" : "BLUE");

/** a stake that counts toward the pot and toward "your stake on that side": confirmed, not cancelled or voided */
export const BOOST_STAKE: ReadonlySet<LiveBetRecord["status"]> = new Set(["placed"]);

/**
 * What a boost costs: the higher of half the round's real pot (rounded up) and twice what you
 * already have on the fighter you boost. Whole points, never below 1.
 */
export function boostCost(pot: number, own: number): number {
  const a = Math.ceil(Math.max(0, pot) * BOOST.potShare);
  const b = BOOST.stakeMultiple * Math.max(0, own);
  return Math.max(1, a, b);
}

/** the show-time window a boost can be bought in (server ms): from the bell to closeBeforeEndMs before the end */
export function boostWindow(lockAt: number, showMs: number): { from: number; to: number } {
  return { from: lockAt, to: lockAt + Math.max(0, showMs - BOOST.closeBeforeEndMs) };
}
export const boostOpenAt = (lockAt: number, showMs: number, now: number): boolean => {
  const w = boostWindow(lockAt, showMs);
  return now >= w.from && now < w.to;
};

/** the round's pot and this wallet's stake on `pick`, from the stored stakes (field `<address>#<n>`, or a bare address) */
export function potAndOwn(bets: Record<string, LiveBetRecord>, addr: string, pick: number): { pot: number; own: number } {
  let pot = 0;
  let own = 0;
  const a = addr.toLowerCase();
  for (const [field, b] of Object.entries(bets)) {
    if (!b || !BOOST_STAKE.has(b.status) || !Number.isFinite(b.stake)) continue;
    pot += b.stake;
    const i = field.indexOf("#");
    const who = i < 0 ? field : field.slice(0, i);
    if (who === a && b.pick === pick) own += b.stake;
  }
  return { pot, own };
}

/**
 * The same from what the room can see: the public bettors list (each wallet's confirmed stakes per
 * fighter: the pot; the house crowd isn't in it) and your own stakes this round.
 */
export function quoteFor(bettors: readonly LiveBettor[], myBets: readonly LiveBetRecord[], pick: number): { pot: number; own: number; cost: number } {
  const pot = bettors.reduce((a, b) => a + (Number.isFinite(b.stake) ? b.stake : 0), 0);
  const own = myBets.filter((b) => b.pick === pick && BOOST_STAKE.has(b.status)).reduce((a, b) => a + b.stake, 0);
  return { pot, own, cost: boostCost(pot, own) };
}

/**
 * The ledger reason of a boost's debit. A boost IS a game spend: the reason starts with "game:",
 * so the ledger moves the season's game-net board, this week's game board (the weekly prize
 * ranking) and the "with games" total by −cost (balance = season points + game result stays
 * true); it never ends in ":bet", so it never counts a played round (the weekly round minimum
 * can't be farmed by boosting). The round is in the ref (boostRef). Tested in
 * live/__tests__/boost-ledger.test.ts.
 */
export const boostReason = (game: LiveGame) => `game:arena-live:${game}:boost`;
/** the ledger ref of a boost's debit: one per (wallet, round, request id), so a retry never charges twice */
export const boostRef = (game: LiveGame, slot: number, req: string) => `${liveRoundId(game, slot)}:boost:${req}`;
/** a client request id */
export const BOOST_REQ_RE = /^[A-Za-z0-9_-]{6,64}$/;
/** a boost's field in the round's boosts hash: the wallet's k-th boost */
export const boostField = (addr: string, k: number) => `${addr.toLowerCase()}#${k}`;
export const boostFieldOwner = (field: string) => {
  const i = field.indexOf("#");
  return i < 0 ? field : field.slice(0, i);
};

/** the public view of a round's boosts, oldest first (the cost and request id stay private); `users`: public names by address */
export function publicBoosts(recs: Record<string, LiveBoostRecord> | null | undefined, now?: number, users?: ReadonlyMap<string, PublicName>): LiveBoost[] {
  return Object.entries(recs ?? {})
    .filter(([, b]) => b && typeof b.at === "number" && (b.pick === 0 || b.pick === 1) && b.status !== "void")
    // a boost still being paid for stays off the public list while its request can still decide it
    // (a refused debit deletes it): only one whose debit never answered (probably paid) is shown
    .filter(([, b]) => now === undefined || b.status !== "pending" || now - b.at >= BOOST.pendingQuietMs)
    .map(([field, b]) => {
      const user = users?.get(boostFieldOwner(field));
      return { name: b.name, ...(user ? { user } : {}), pick: b.pick, at: b.at };
    })
    .sort((a, b) => a.at - b.at || a.pick - b.pick || a.name.localeCompare(b.name));
}

/** one boost as a stable id (server copies and the booster's own copy are the same boost) */
export const boostId = (b: LiveBoost) => `${b.name}|${b.pick}|${b.at}`;
/** merge boost lists, oldest first, without duplicates */
export function mergeBoosts(...lists: (readonly LiveBoost[] | null | undefined)[]): LiveBoost[] {
  const by = new Map<string, LiveBoost>();
  // a copy without the @name (the answer to a purchase) never hides one that has it
  for (const l of lists)
    for (const b of l ?? []) {
      const user = b.user ?? by.get(boostId(b))?.user;
      by.set(boostId(b), user && !b.user ? { ...b, user } : b);
    }
  return [...by.values()].sort((a, b) => a.at - b.at || a.pick - b.pick);
}

/* ── the room's view: can you boost, which side, what it costs ───────────────────────────── */

export type BoostState =
  /** not a fight game, or the fight isn't on: nothing to show */
  | "hidden"
  /** the fight is on but boosts have closed (the last seconds) */
  | "closed"
  /** a guest or signed out: boosts take real points */
  | "guest"
  | "signed-out"
  /** signed in, but nothing on this fight */
  | "no-stake"
  /** you've used your boosts for this round */
  | "limit"
  /** demo mode (pretend points) or real: pick a side */
  | "open";

export type BoostOption = {
  pick: number;
  corner: Corner;
  name: string;
  /** what this boost costs now (the server confirms it) */
  cost: number;
  /** what you have on this fighter (confirmed stakes) */
  own: number;
  /** null: you can boost this side; else why not */
  why: string | null;
};

export type BoostView = {
  state: BoostState;
  /** this round's boosts pay back (LIVE.boostBackAt) */
  back: boolean;
  /** one plain line for the state (empty for "hidden") */
  note: string;
  /** one per corner while open (a side you don't back says why) */
  options: BoostOption[];
  /** boosts you can still buy this round */
  left: number;
  /** ms until boosts close (0 when closed) */
  closesIn: number;
};

export type BoostViewInput = {
  game: LiveGame;
  /** entrant names, in corner order (0 = red, 1 = blue) */
  names: readonly string[];
  now: number;
  /** null while betting (no reveal yet) */
  lockAt: number | null;
  showMs: number | null;
  signedIn: boolean | null;
  guest: boolean;
  demo: boolean;
  /** what you have of what you're paying with: Points, or sPoints when `sp` */
  balance: number | null;
  sp?: boolean;
  bettors: readonly LiveBettor[];
  /** your stakes on this round */
  myBets: readonly LiveBetRecord[];
  /** boosts you've bought this round */
  mine: number;
  /** a price the server quoted per fighter (a "price" refusal): the cost shown is never below it */
  floor?: Readonly<Record<number, number>>;
};

const fmt = (n: number) => n.toLocaleString("en-US");

/** the boost panel's state: the server enforces the same rules (live/core.ts boost) */
export function boostView(x: BoostViewInput): BoostView {
  const back = x.lockAt !== null && boostBackOn(x.game, x.lockAt);
  const hidden: BoostView = { state: "hidden", back, note: "", options: [], left: 0, closesIn: 0 };
  if (!isBoostGame(x.game) || x.lockAt === null || x.showMs === null) return hidden;
  const w = boostWindow(x.lockAt, x.showMs);
  if (x.now < w.from || x.now >= x.lockAt + x.showMs) return hidden;
  const left = Math.max(0, BOOST.maxPerRound - x.mine);
  const closesIn = Math.max(0, w.to - x.now);
  const unit = ARENA_GAMES[x.game].playUnit;
  if (x.now >= w.to) return { state: "closed", back, note: `boosts closed for this ${unit}: it's nearly over.`, options: [], left, closesIn: 0 };
  if (x.guest) return { state: "guest", back, note: "boosts use real SIMP Points: sign in with your wallet and bet on a fighter to boost them next time.", options: [], left, closesIn };
  if (x.signedIn !== true && !x.demo) return { state: "signed-out", back, note: "sign in with your wallet and bet on a fighter to boost them.", options: [], left, closesIn };
  const backed = new Set(x.myBets.filter((b) => BOOST_STAKE.has(b.status)).map((b) => b.pick));
  if (!backed.size) return { state: "no-stake", back, note: `only bettors can boost: you need a bet on this ${unit}. bet the next one, then boost your fighter.`, options: [], left, closesIn };
  if (left === 0) return { state: "limit", back, note: `you've used your ${BOOST.maxPerRound} boosts for this ${unit}.`, options: [], left, closesIn };
  const options: BoostOption[] = [0, 1].map((pick) => {
    const q = quoteFor(x.bettors, x.myBets, pick);
    const cost = Math.max(q.cost, x.floor?.[pick] ?? 0);
    const corner = cornerOf(pick);
    const name = x.names[pick] ?? `${corner.toLowerCase()} corner`;
    const why = !backed.has(pick)
      ? `you have no bet on ${name} (${corner}).`
      : x.balance !== null && x.balance < cost
        ? `a boost costs ${fmt(cost)}: you have ${fmt(x.balance)}${x.demo ? " pretend" : ""} ${x.sp ? "sPoints" : "points"}.`
        : null;
    return { pick, corner, name, cost, own: q.own, why };
  });
  return { state: "open", back, note: `${left} of ${BOOST.maxPerRound} boosts left · boosts close in ${Math.ceil(closesIn / 1000)} s`, options, left, closesIn };
}

/** the banner line: "POWER BOOST · Spike · by 0x12ab…cdef" */
export const boostBanner = (fighter: string, by: string) => `POWER BOOST · ${fighter} · by ${by}`;

/** the short name a wallet's boosts carry (as the bettors list shows it) */
export const boostName = (addr: string) => shortAddr(addr.toLowerCase());

/** the smallest stake there is: a boost always costs at least twice it */
export const MIN_BOOST = BOOST.stakeMultiple * BET_STEPS[0];
