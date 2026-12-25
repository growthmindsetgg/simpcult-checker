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
 * Each server seed is used for exactly one round. A live round (live/schedule.ts) is the same
 * commit–reveal with the public client seed "live-<game>-<slot>" and nonce = slot; its lineup is
 * live/schedule.liveLineup (a v4 Derby round draws from the v4 stable), which `verifyRound` uses
 * for it.
 */
import { ARENA_GAMES, type ArenaGameId } from "./config";
import { SCRIPT_VERSION, fightScript, fightScriptV1, fightScriptV3, fightScriptRested, fightScriptV6, fightScriptV7, fightScriptV7Rested, lineupFor, raceScript, raceScriptV1, raceScriptV3, raceScriptV4, raceScriptV5, settle, specialtiesOf, winnerFromDigest, type AnyScript, type Lineup, type Script, type Settlement } from "./engine";
import { isLiveGame, liveClientSeed, liveLineup, slotInfo } from "./live/schedule";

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
 * message, same seed). A stored script says which it is: it carries `v: 2`, `v: 3`, `v: 4`, `v: 5`
 * `v: 6`, `v: 7` or `v: 8`. Versions 3, 4 and 8 change races only; a v3/v4 fight is the v2 fight. v4 races, and
 * version 8 (the same race on Derby v5's longer oval), read the lineup's running styles (a v4
 * lineup: engine.lineupForDerbyV4). Versions 5, 6 and 7 are Chog
 * Fight v3, v6 and v7 (Chog only; any other fight asked for them is the v2 fight); v6 and v7 read the two fighters'
 * specialties by their ids (engine.specialtiesOf: config.CHOG_SPECIALTY), never from the lineup's
 * weights, so the lineup and the winner stay exactly what they are for every version.
 */
export async function scriptFor(game: ArenaGameId, lineup: Lineup, winner: number, serverSeed: string, clientSeed: string, nonce: number): Promise<Script>;
export async function scriptFor(game: ArenaGameId, lineup: Lineup, winner: number, serverSeed: string, clientSeed: string, nonce: number, version: number): Promise<AnyScript>;
export async function scriptFor(game: ArenaGameId, lineup: Lineup, winner: number, serverSeed: string, clientSeed: string, nonce: number, version = SCRIPT_VERSION): Promise<AnyScript> {
  const sign = await hmac(serverSeed);
  const bytes = await sign(`${ARENA_GAMES[game].fairnessVersion}:script:${clientSeed}:${nonce}`);
  const fight = ARENA_GAMES[game].kind === "fight";
  if (version === 1) return fight ? fightScriptV1(bytes, winner) : raceScriptV1(bytes, winner, lineup.entrants.length);
  // Chog Fight v3 (version 5, live Chog rounds from LIVE.chogV3.at) and v6 (version 6, from
  // LIVE.chogV6.at) and v7 (version 7, from LIVE.chogV7.at); any other fight, and Chog before them, is v2
  if (fight) {
    // the longer rests (from LIVE.rests.at): 9 is Chog's v7 fight, 10 is Moncock's v2 fight
    if (game === "chog-fight" && version === 9) return fightScriptV7Rested(bytes, winner, specialtiesOf(lineup));
    if (game === "moncock-fight" && version === 10) return fightScriptRested(bytes, winner);
    if (game === "chog-fight" && version === 7) return fightScriptV7(bytes, winner, specialtiesOf(lineup));
    if (game === "chog-fight" && version === 6) return fightScriptV6(bytes, winner, specialtiesOf(lineup));
    return version === 5 && game === "chog-fight" ? fightScriptV3(bytes, winner) : fightScript(bytes, winner);
  }
  if (version === 2) return raceScript(bytes, winner, lineup.entrants.length);
  if (version === 3) return raceScriptV3(bytes, winner, lineup.entrants.length);
  const styles = lineup.entrants.map((e) => e.style ?? "stalker");
  return version === 8 ? raceScriptV5(bytes, winner, lineup.entrants.length, styles) : raceScriptV4(bytes, winner, lineup.entrants.length, styles);
}

/** the generator version a stored script came from */
export const scriptVersionOf = (s: AnyScript): number => (s.v === 10 ? 10 : s.v === 9 ? 9 : s.v === 8 ? 8 : s.v === 7 ? 7 : s.v === 6 ? 6 : s.v === 5 ? 5 : s.v === 4 ? 4 : s.v === 3 ? 3 : s.v === 2 ? 2 : 1);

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
  /**
   * A live round's number. Optional: a round with the live client seed ("live-<game>-<nonce>") is
   * recognised as live round `nonce`. A live round is checked against its own lineup (liveLineup)
   * and the payout rule of its lock time.
   */
  slot?: number;
  /**
   * the round's time, for the payout rule (engine.winOf): a solo round's record `at` (when it was
   * played). Omitted: a live round's lock time, else now. Given, it wins (a solo client seed may
   * happen to look like a live one)
   */
  at?: number;
};

export type VerifyResult = { hashOk: boolean; outcomeOk: boolean; lineup: Lineup; recomputed: Settlement };

/** the live round a claim is about, if any: its `slot`, or the live client seed with nonce = slot */
function liveRoundOf(v: VerifyInput) {
  const game = v.game;
  if (!isLiveGame(game)) return null;
  if (v.slot !== undefined) return { game, slot: v.slot };
  return v.clientSeed === liveClientSeed(game, v.nonce) ? { game, slot: v.nonce } : null;
}

/**
 * Recompute a round. Without a `lineup`, a live round (see VerifyInput.slot) is checked against its
 * own live lineup (a v4 Derby round's comes from the v4 stable) and a solo round against the house
 * roster (engine.lineupFor); a round with staked entrants shows its lineup in the response and is
 * checked against that. The payout is priced by the rule of the round's time: `at` when given (a
 * solo round's record carries it), else a live round's lock time, else now.
 */
export async function verifyRound(v: VerifyInput, lineup?: Lineup): Promise<VerifyResult> {
  const live = liveRoundOf(v);
  const L = lineup ?? (live ? liveLineup(live.game, live.slot, v.serverSeedHash) : lineupFor(v.game, v.serverSeedHash));
  const at = v.at ?? (live ? slotInfo(live.game, live.slot).lockAt : undefined);
  const hashOk = (await sha256Hex(v.serverSeed)) === v.serverSeedHash.toLowerCase();
  const winner = await winnerFor(v.game, L, v.serverSeed, v.clientSeed, v.nonce);
  const recomputed = settle(L, v.pick, v.stake, winner, at);
  return { hashOk, outcomeOk: recomputed.winner === v.winner && recomputed.win === v.win, lineup: L, recomputed };
}
