import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { describe, it } from "node:test";
import { lineupFor } from "../../engine";
import { randomHex, scriptFor, sha256Hex, winnerFor } from "../../fair";
import { FORM_WINDOW, formGuide, summarize, type PastRound } from "../form";
import { LIVE_GAMES, liveClientSeed, slotInfo, type LiveGame } from "../schedule";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

async function pastRounds(game: LiveGame, from: number, to: number) {
  const out: PastRound[] = [];
  for (let k = from; k < to; k++) {
    const seed = randomHex(32);
    const hash = await sha256Hex(seed);
    const lineup = lineupFor(game, hash);
    const winner = await winnerFor(game, lineup, seed, liveClientSeed(game, k), k);
    const script = await scriptFor(game, lineup, winner, seed, liveClientSeed(game, k), k);
    out.push(summarize(game, k, slotInfo(game, k).lockAt, lineup, winner, script));
  }
  return out;
}

describe("form guide", () => {
  for (const game of LIVE_GAMES) {
    it(`${game}: reads only earlier rounds, and its numbers add up`, async () => {
      const slot = 400;
      const past = await pastRounds(game, slot - FORM_WINDOW - 5, slot + 3); // includes later rounds: must be ignored
      const lineup = lineupFor(game, randomHex(32));
      const g = formGuide(game, slot, slotInfo(game, slot).lockAt, lineup, past);
      assert.equal(g.window.rounds, FORM_WINDOW);
      assert.equal(g.entries.length, lineup.entrants.length);
      const chance = g.entries.reduce((a, e) => a + e.chance, 0);
      assert.ok(Math.abs(chance - 1) < 1e-9, "chances sum to 1");
      const used = past.filter((p) => p.slot < slot && p.slot >= slot - FORM_WINDOW);
      for (const e of g.entries) {
        const mine = used.filter((p) => p.ids.includes(e.id));
        assert.equal(e.starts, mine.length);
        assert.equal(e.wins, mine.filter((p) => p.ids[p.winner] === e.id).length);
        assert.ok(e.last.length <= 6 && e.last.every((r) => r.slot < slot));
        if (e.rest.roundsOff !== null) assert.equal(e.rest.roundsOff, slot - mine.sort((a, b) => b.slot - a.slot)[0].slot - 1);
        assert.ok(e.condition > 0.6 && e.condition < 1.4);
      }
      if (game !== "molandak-race") assert.ok(g.h2h && g.h2h.wins[0] + g.h2h.wins[1] === g.h2h.meetings);
    });
  }
});
