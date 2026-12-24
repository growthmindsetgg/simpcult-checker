/**
 * Arena RTP: exact per-lineup return (sum over entrants of p × multiplier) over many lineups for
 * each game (the live Derby's own lineups too, drawn since v4 and the same in v5: 2–10 runners, and 5–10 from LIVE.derbyField5.at), plus an HMAC Monte Carlo of real rounds.
 *   node src/games/arena/sim/run.mjs [rounds]
 */
import { webcrypto } from "node:crypto";
import { ARENA_GAMES, ARENA_GAME_IDS, DERBY_FIELD5, TARGET_RTP } from "../config";
import { lineupFor, lineupForDerbyV4, type Lineup } from "../engine";
import { randomHex, sha256Hex, winnerFor } from "../fair";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

const rounds = Number(process.argv.find((a) => /^\d+$/.test(a)) ?? 200_000);
let worst = 0;
const tables: { game: (typeof ARENA_GAME_IDS)[number]; name: string; lineup: (hash: string) => Lineup }[] = [
  ...ARENA_GAME_IDS.map((game) => ({ game, name: ARENA_GAMES[game].name, lineup: (h: string) => lineupFor(game, h) })),
  { game: "molandak-race", name: "Derby v4", lineup: (h: string) => lineupForDerbyV4(h) },
  { game: "molandak-race", name: "Derby v4 and v5, 5+ runners (live)", lineup: (h: string) => lineupForDerbyV4(h, DERBY_FIELD5.fieldOdds, DERBY_FIELD5.minField) },
];
for (const { game, name, lineup } of tables) {
  let maxPick = 0;
  let minPick = Infinity;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < 20_000; i++) {
    const L = lineup(randomHex(32));
    for (const e of L.entrants) {
      const r = (e.weight / L.total) * e.multiplier;
      maxPick = Math.max(maxPick, r);
      minPick = Math.min(minPick, r);
      sum += r;
      n++;
    }
  }
  worst = Math.max(worst, maxPick);
  // Monte Carlo: back a random entrant each round, 1 point, real HMAC draws
  let staked = 0;
  let back = 0;
  const mc = Math.max(1, Math.floor(rounds / tables.length));
  for (let i = 0; i < mc; i++) {
    const seed = randomHex(32);
    const L = lineup(await sha256Hex(seed));
    const pick = i % L.entrants.length;
    const w = await winnerFor(game, L, seed, "simulator-seed", i);
    staked += 1;
    if (w === pick) back += L.entrants[pick].multiplier;
  }
  console.log(
    `${name.padEnd(16)} exact per pick: avg ${((sum / n) * 100).toFixed(3)}%  min ${(minPick * 100).toFixed(3)}%  max ${(maxPick * 100).toFixed(3)}%   HMAC ${mc} rounds: ${((back / staked) * 100).toFixed(2)}%`,
  );
}
console.log(`target ${(TARGET_RTP * 100).toFixed(1)}%: worst pick ${(worst * 100).toFixed(3)}% ${worst <= TARGET_RTP + 1e-9 ? "OK (never above)" : "ABOVE TARGET"}`);
if (worst > TARGET_RTP + 1e-9) process.exit(1);
