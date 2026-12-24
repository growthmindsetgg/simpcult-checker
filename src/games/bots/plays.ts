/**
 * The house bots' plays at the solo tables: a pure function of the clock (a new one every 6–18 s,
 * the same for every visitor). No React, no CSS, no I/O, so it runs in `npm test` as well as in
 * TableBots. Bots never touch SIMP Points: nothing here is sent to or read from the server.
 */
import { BOTS, BOT_ADDRESS_SHARE, madeUpAddress } from "@/games/arena/live/schedule";

export type SoloGame = "slot" | "roulette" | "blackjack";

/** `name`: what the bot goes by in this play, its own name or a made-up wallet-style one (always shown with the "Bot" tag) */
export type Play = { at: number; bot: (typeof BOTS)[number]; name: string; stake: number; text: string; net: number };

/** one possible play per bucket of this many ms */
export const BUCKET = 6000;
export const STAKES: Record<SoloGame, readonly number[]> = {
  slot: [10, 25, 50, 100, 250],
  roulette: [10, 20, 50, 100, 250, 500],
  blackjack: [10, 20, 50, 100, 200],
};
/** each style's habit: how high it stakes (0 low .. 1 high) and how often it sits a beat out */
const HABIT: Record<string, { hi: number; rest: number }> = { safe: { hi: 0.1, rest: 0.5 }, steady: { hi: 0.35, rest: 0.35 }, degen: { hi: 0.95, rest: 0.25 }, chalk: { hi: 0.5, rest: 0.4 }, wild: { hi: 0.7, rest: 0.3 } };

function hash(n: number, salt: number) {
  let a = (n * 2654435761 + salt * 40503) >>> 0;
  a = Math.imul(a ^ (a >>> 15), a | 1);
  a ^= a + Math.imul(a ^ (a >>> 7), a | 61);
  return ((a ^ (a >>> 14)) >>> 0) / 4294967296;
}

const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

/** the play in bucket `k` (null: the picked bot sat this one out) */
export function playAt(game: SoloGame, k: number): Play | null {
  const p = plainPlay(game, k);
  if (!p) return null;
  let i = 8; // numbers the play itself doesn't use, so plays are the same as before
  const r = () => hash(k, i++ + game.length * 101);
  return { ...p, name: r() < BOT_ADDRESS_SHARE ? madeUpAddress(r) : p.bot.name };
}

function plainPlay(game: SoloGame, k: number): Omit<Play, "name"> | null {
  const r = (i: number) => hash(k, i + game.length * 101);
  const bot = BOTS[Math.floor(r(1) * BOTS.length)];
  const habit = HABIT[bot.style] ?? HABIT.steady;
  if (r(2) < habit.rest) return null;
  const steps = STAKES[game];
  const idx = Math.min(steps.length - 1, Math.floor(Math.pow(r(3), 1.6 - habit.hi) * steps.length * (0.4 + habit.hi)));
  const stake = steps[Math.max(0, idx)];
  const at = k * BUCKET + Math.floor(r(4) * BUCKET);
  if (game === "slot") {
    const x = r(5);
    const mult = x < 0.012 ? 25 : x < 0.05 ? 8 : x < 0.14 ? 3 : x < 0.3 ? 1.5 : 0;
    return { at, bot, stake, net: Math.round(stake * mult) - stake, text: mult ? `hit a ×${mult} line` : "no line" };
  }
  if (game === "roulette") {
    const n = Math.floor(r(5) * 37);
    const color = n === 0 ? "green" : RED.has(n) ? "red" : "black";
    const onNumber = bot.style === "degen" || bot.style === "wild" ? r(6) < 0.6 : r(6) < 0.08;
    if (onNumber) {
      const pick = Math.floor(r(7) * 37);
      return { at, bot, stake, net: pick === n ? stake * 35 : -stake, text: `${pick} straight up · ball on ${n} ${color}` };
    }
    const pickRed = r(7) < 0.5;
    const won = (pickRed && color === "red") || (!pickRed && color === "black");
    return { at, bot, stake, net: won ? stake : -stake, text: `${pickRed ? "red" : "black"} · ball on ${n} ${color}` };
  }
  const x = r(5);
  const [net, text] = x < 0.045 ? [Math.round(stake * 1.5), "blackjack"] : x < 0.47 ? [stake, "beat the dealer"] : x < 0.55 ? [0, "push"] : [-stake, x < 0.7 ? "busted" : "dealer had it"];
  return { at, bot, stake, net, text };
}

/** the latest `n` plays at or before `now`, newest first (looks back at most 60 buckets) */
export function recent(game: SoloGame, now: number, n: number): Play[] {
  const out: Play[] = [];
  for (let k = Math.floor(now / BUCKET); out.length < n && k > Math.floor(now / BUCKET) - 60; k--) {
    const p = playAt(game, k);
    if (p && p.at <= now) out.push(p);
  }
  return out;
}

/** a stable avatar hue for a bot id */
export const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
