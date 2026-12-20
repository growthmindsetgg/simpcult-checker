/**
 * Provably fair commit–reveal for the arena games, shared by server and browser (WebCrypto only).
 *
 *  1. Before you bet, the server picks a random 32-byte `serverSeed`, assigns the round a `nonce`
 *     (your round counter for that game), and shows `serverSeedHash = sha256(serverSeed)`. The
 *     round's lineup and odds are a public function of that hash (engine.lineupFor), so they are
 *     fixed before you pick.
 *  2. You send your pick, your stake and your own `clientSeed`.
 *  3. digest(round) = HMAC-SHA256(key = serverSeed, msg = "<version>:" + clientSeed + ":" + nonce + ":" + round),
 *     from round 0. The first big-endian uint32 below the rejection limit, mod the lineup's total
 *     weight, lands in the WINNER's weight band (engine.winnerFromDigest), so every entrant wins
 *     with exactly weight / total.
 *     The show (the fight's rounds, the race's splits) comes from a separate message,
 *     "<version>:script:" + clientSeed + ":" + nonce, so it can't influence the result; its
 *     generator is versioned (engine.SCRIPT_VERSION), and old scripts re-derive with scriptFor(…, 1).
 *  4. After the round the server reveals `serverSeed`; `verifyRound` recomputes everything.
 *
 * Each server seed is used for exactly one round.
 */
import { ARENA_GAMES, type ArenaGameId } from "./config";
import { SCRIPT_VERSION, fightScript, fightScriptV1, lineupFor, raceScript, raceScriptV1, raceScriptV3, raceScriptV4, settle, winnerFromDigest, type AnyScript, type Lineup, type Script, type Settlement } from "./engine";

const enc = new TextEncoder();

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("WebCrypto is not available in this environment");
  return s;
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

export function randomHex(byteLength = 32): string {
  const b = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(b);
  return toHex(b);
}

export async function sha256Hex(input: string): Promise<string> {
  const d = await subtle().digest("SHA-256", enc.encode(input));
  return toHex(new Uint8Array(d));
}

/** Client seeds: 8–64 chars of [A-Za-z0-9_-]. */
export const CLIENT_SEED_RE = /^[A-Za-z0-9_-]{8,64}$/;

const MAX_ROUNDS = 16;

async function hmac(serverSeed: string) {
  const key = await subtle().importKey("raw", enc.encode(serverSeed), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return async (msg: string) => new Uint8Array(await subtle().sign("HMAC", key, enc.encode(msg)));
}

/** the winner's index in the lineup for (serverSeed, clientSeed, nonce) */
export async function winnerFor(game: ArenaGameId, lineup: Lineup, serverSeed: string, clientSeed: string, nonce: number): Promise<number> {
  const sign = await hmac(serverSeed);
  const v = ARENA_GAMES[game].fairnessVersion;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const w = winnerFromDigest(await sign(`${v}:${clientSeed}:${nonce}:${round}`), lineup);
    if (w !== null) return w;
  }
  throw new Error("no winner after the maximum number of rounds");
}

/**
 * The show for a decided round, from its own HMAC message (never the winner's). `version` picks
 * the generator: the current one for new rounds; 1 or 2 re-derives a script made before (same
 * message, same seed). A stored script says which it is: it carries `v: 2`, `v: 3` or `v: 4`.
 * Versions 3 and 4 change races only; a v3/v4 fight is the v2 fight. v4 races read the lineup's
 * running styles (a v4 lineup: engine.lineupForDerbyV4).
 */
export async function scriptFor(game: ArenaGameId, lineup: Lineup, winner: number, serverSeed: string, clientSeed: string, nonce: number): Promise<Script>;
export async function scriptFor(game: ArenaGameId, lineup: Lineup, winner: number, serverSeed: string, clientSeed: string, nonce: number, version: number): Promise<AnyScript>;
export async function scriptFor(game: ArenaGameId, lineup: Lineup, winner: number, serverSeed: string, clientSeed: string, nonce: number, version = SCRIPT_VERSION): Promise<AnyScript> {
  const sign = await hmac(serverSeed);
  const bytes = await sign(`${ARENA_GAMES[game].fairnessVersion}:script:${clientSeed}:${nonce}`);
  const fight = ARENA_GAMES[game].kind === "fight";
  if (version === 1) return fight ? fightScriptV1(bytes, winner) : raceScriptV1(bytes, winner, lineup.entrants.length);
  if (fight) return fightScript(bytes, winner);
  if (version === 2) return raceScript(bytes, winner, lineup.entrants.length);
  if (version === 3) return raceScriptV3(bytes, winner, lineup.entrants.length);
  return raceScriptV4(bytes, winner, lineup.entrants.length, lineup.entrants.map((e) => e.style ?? "stalker"));
}

/** the generator version a stored script came from */
export const scriptVersionOf = (s: AnyScript): number => (s.v === 4 ? 4 : s.v === 3 ? 3 : s.v === 2 ? 2 : 1);

export type VerifyInput = {
  game: ArenaGameId;
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  pick: number;
  stake: number;
  /** what the server claimed */
  winner: number;
  win: number;
};

export type VerifyResult = { hashOk: boolean; outcomeOk: boolean; lineup: Lineup; recomputed: Settlement };

/**
 * Recompute a round. Uses the house roster, so it checks house rounds exactly; a round with
 * staked entrants shows its lineup in the response and is checked against that.
 */
export async function verifyRound(v: VerifyInput, lineup: Lineup = lineupFor(v.game, v.serverSeedHash)): Promise<VerifyResult> {
  const hashOk = (await sha256Hex(v.serverSeed)) === v.serverSeedHash.toLowerCase();
  const winner = await winnerFor(v.game, lineup, v.serverSeed, v.clientSeed, v.nonce);
  const recomputed = settle(lineup, v.pick, v.stake, winner);
  return { hashOk, outcomeOk: recomputed.winner === v.winner && recomputed.win === v.win, lineup, recomputed };
}
