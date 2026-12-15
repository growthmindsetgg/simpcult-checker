/**
 * Demo mode (`?demo=1`): a local stand-in for the arena API, so the games can be tried without a
 * wallet. Same engine and fairness code as the server; points are pretend and nothing is sent.
 * On in dev builds and on Vercel preview hosts (*.vercel.app), where the real arena API refuses to
 * run because previews share production's points database. Never on simpcult.com.
 */
import type { ArenaGameId } from "../config";
import { lineupFor, settle } from "../engine";
import { randomHex, scriptFor, sha256Hex, winnerFor } from "../fair";
import type { ArenaPlayResponse, ArenaState } from "../types";

export const demoOn = (): boolean => {
  if (typeof window === "undefined") return false;
  const allowed = process.env.NODE_ENV !== "production" || window.location.hostname.endsWith(".vercel.app");
  return allowed && new URLSearchParams(window.location.search).get("demo") === "1";
};

const noSubscribe = () => () => {};
/** demoOn() for render: false on the server and during hydration, the real value after */
export const demoSnapshot = { subscribe: noSubscribe, get: demoOn, server: () => false };

/** `?winner=N` forces the shown winner (screenshots of a win/loss); fairness then reads "failed" */
const forcedWinner = (): number | null => {
  const v = new URLSearchParams(window.location.search).get("winner");
  return v !== null && /^\d$/.test(v) ? Number(v) : null;
};

type Commit = { seed: string; hash: string; nonce: number };

export function demoApi(game: ArenaGameId) {
  let balance = 10_000;
  let nonce = 0;
  let commit: Commit | null = null;
  const fresh = async (): Promise<Commit> => {
    const seed = randomHex(32);
    commit = { seed, hash: await sha256Hex(seed), nonce: ++nonce };
    return commit;
  };
  return async (path: "state" | "play", body?: { pick: number; stake: number; clientSeed: string }): Promise<ArenaState | ArenaPlayResponse> => {
    const c = commit ?? (await fresh());
    if (path === "state") {
      return { game, address: "0xdemo", balance, serverSeedHash: c.hash, nonce: c.nonce, lineup: lineupFor(game, c.hash), recent: [] };
    }
    const lineup = lineupFor(game, c.hash);
    const { pick, stake, clientSeed } = body!;
    const fw = forcedWinner();
    const winner = fw !== null && fw < lineup.entrants.length ? fw : await winnerFor(game, lineup, c.seed, clientSeed, c.nonce);
    const s = settle(lineup, pick, stake, winner);
    const script = await scriptFor(game, lineup, winner, c.seed, clientSeed, c.nonce);
    balance += s.win - stake;
    const next = await fresh();
    return {
      roundId: `${game}-demo-${c.nonce}`,
      game,
      at: Date.now(),
      lineup,
      pick,
      stake,
      winner,
      multiplier: s.multiplier,
      win: s.win,
      nonce: c.nonce,
      clientSeed,
      serverSeed: c.seed,
      serverSeedHash: c.hash,
      script,
      nextServerSeedHash: next.hash,
      nextNonce: next.nonce,
      nextLineup: lineupFor(game, next.hash),
      balance,
    };
  };
}
