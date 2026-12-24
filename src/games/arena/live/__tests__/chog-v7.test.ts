import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { specialtiesOf, fightScriptV6, fightScriptV7, type FightScriptV3 } from "../../engine";
import { scriptFor, scriptVersionOf, verifyRound, winnerFor } from "../../fair";
import { decisionWinner, fightPlan, showDuration } from "../../ui/timeline";
import { LIVE, chogV3SlotFor, chogV6SlotFor, chogV7AtFrom, chogV7Slot, chogV7SlotFor, liveClientSeed, liveLineup, liveScriptVersion, restsSlot, showMaxOf, slotInfo, type LiveGame } from "../schedule";

/**
 * Chog Fight v7 (script version 7, from LIVE.chogV7.at; owner, 2026-12-23: "scores must be random,
 * but the correct winner is declared"): v6's fight to the byte, its decisions scored by three
 * judges who each score on their own. Every Chog round before the cutover keeps its version.
 */
const SECRET = "pin-secret-pin-secret-pin-secret-0001";
const seedOf = (g: string, s: number) => createHmac("sha256", SECRET).update(`${LIVE.tag}:${g}:${s}`).digest("hex");
const V3 = chogV3SlotFor(LIVE.chogV3.at);
const V6 = chogV6SlotFor(LIVE.chogV6.at);
const V7 = chogV7SlotFor(LIVE.chogV7.at);

async function roundOf(game: LiveGame, slot: number, version: number = liveScriptVersion(game, slot, V3, V6, V7)) {
  const seed = seedOf(game, slot);
  const hash = createHash("sha256").update(seed).digest("hex");
  const lineup = liveLineup(game, slot, hash);
  const winner = await winnerFor(game, lineup, seed, liveClientSeed(game, slot), slot);
  return { seed, hash, lineup, winner, script: (await scriptFor(game, lineup, winner, seed, liveClientSeed(game, slot), slot, version)) as FightScriptV3 };
}
const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const S = ["striker", "brawler", "wrestler", "high-flyer", "technician"] as const;

describe("Chog Fight v7: the cards", () => {
  const N = 3_000;
  const FIGHTS = Array.from({ length: N }, (_, i) => {
    const w = i % 2;
    const spec = [S[i % 5], S[(i >> 1) % 5]] as const;
    return { w, v7: fightScriptV7(bytesOf(`v7:${i}`), w, spec), v6: fightScriptV6(bytesOf(`v7:${i}`), w, spec) };
  });
  const decisions = FIGHTS.flatMap((f) => (f.v7.end.how === "decision" ? [{ ...f, cards: f.v7.end.cards, split: !!f.v7.end.split }] : []));

  it("everything but a decision's cards is v6's, blow for blow", () => {
    for (const { v6, v7 } of FIGHTS) {
      assert.equal(v7.v, 7);
      assert.equal(v7.end.how, v6.end.how);
      const { end: a, v: _a, ...rest7 } = v7;
      const { end: b, v: _b, ...rest6 } = v6;
      void [_a, _b];
      assert.deepEqual(rest7, rest6);
      if (a.how !== "decision") assert.deepEqual(a, b);
      assert.equal(showDuration(v7), showDuration(v6));
    }
  });

  it("the winner always holds at least two of the three cards, no card is level, and a split has exactly one the other way (never the last)", () => {
    assert.ok(decisions.length > 600);
    for (const { w, cards, split } of decisions) {
      assert.equal(cards.length, 3);
      assert.equal(decisionWinner(cards), w);
      const forW = cards.map((c) => c[w] > c[1 - w]);
      assert.ok(cards.every(([a, b]) => a !== b));
      assert.equal(forW.filter(Boolean).length, split ? 2 : 3);
      assert.equal(forW[2], true);
      for (const [a, b] of cards) assert.ok(Math.max(a, b) <= 30 && Math.min(a, b) >= 24, `${a}-${b}`);
    }
  });

  it("the cards vary: never three alike, hundreds of different sets, no set more than one decision in ten", () => {
    const sets = new Map<string, number>();
    for (const { w, cards } of decisions) {
      const k = cards.map((c) => `${c[w]}-${c[1 - w]}`);
      assert.ok(new Set(k).size > 1, k.join(" "));
      sets.set(k.join(" "), (sets.get(k.join(" ")) ?? 0) + 1);
    }
    assert.ok(sets.size > 120, `${sets.size} different sets`);
    assert.ok(Math.max(...sets.values()) / decisions.length < 0.1);
  });

  it("is a pure function of its bytes, winner and specialties", () => {
    for (let i = 0; i < 50; i++) assert.deepEqual(fightScriptV7(bytesOf(`p${i}`), i % 2, ["striker", "technician"]), fightScriptV7(bytesOf(`p${i}`), i % 2, ["striker", "technician"]));
  });
});

describe("Chog Fight v7: the cutover", () => {
  it("version 7 from the first Chog lock at or after LIVE.chogV7.at, with the boost switch; everything before keeps its version", () => {
    assert.ok(V7 > V6);
    assert.ok(slotInfo("chog-fight", V7).lockAt >= LIVE.chogV7.at && slotInfo("chog-fight", V7 - 1).lockAt < LIVE.chogV7.at);
    if (process.env.NODE_ENV !== "development") assert.equal(chogV7Slot, V7);
    for (const [slot, v] of [[0, 3], [V3, 5], [V6 - 1, 5], [V6, 6], [V7 - 1, 6], [V7, 7], [restsSlot - 1, 7], [restsSlot, 9]] as const) assert.equal(liveScriptVersion("chog-fight", slot), v, `round ${slot}`);
    for (const slot of [0, V6, V7, restsSlot - 1]) {
      assert.equal(liveScriptVersion("moncock-fight", slot), 3);
      assert.equal(liveScriptVersion("molandak-race", slot), liveScriptVersion("molandak-race", slot, Infinity, Infinity, Infinity));
    }
    assert.equal(LIVE.boostBackAt, LIVE.chogV7.at, "one switch time for the release");
  });

  it("only `next dev` can move it", () => {
    const dev = "2026-12-20T00:00:00Z";
    assert.equal(chogV7AtFrom({ NODE_ENV: "production", NEXT_PUBLIC_CHOG_V7_AT: dev }), LIVE.chogV7.at);
    assert.equal(chogV7AtFrom({ NODE_ENV: "test", NEXT_PUBLIC_CHOG_V7_AT: dev }), LIVE.chogV7.at);
    assert.equal(chogV7AtFrom({ NODE_ENV: "development", NEXT_PUBLIC_CHOG_V7_AT: dev }), Date.parse(dev));
  });

  it("live rounds: v6 up to the cutover, v7 from it; the same winner, a show that fits, and the round verifies", async () => {
    for (let slot = V7 - 5; slot < V7 + 60; slot++) {
      const r = await roundOf("chog-fight", slot);
      const v = slot < V7 ? 6 : 7;
      assert.equal(r.script.v, v);
      assert.equal(scriptVersionOf(r.script), v);
      assert.ok(showDuration(r.script) <= showMaxOf("chog-fight", slot));
      const plan = fightPlan(r.script);
      assert.ok(plan.v3 && plan.v6);
      assert.deepEqual(plan.spec, specialtiesOf(r.lineup));
      const check = await verifyRound({ game: "chog-fight", serverSeed: r.seed, serverSeedHash: r.hash, clientSeed: liveClientSeed("chog-fight", slot), nonce: slot, pick: 0, stake: 100, winner: r.winner, win: r.winner === 0 ? Math.floor((100 * Math.round(r.lineup.entrants[0].multiplier * 100)) / 100) : 0, slot });
      assert.ok(check.hashOk && check.outcomeOk, `round ${slot} verifies`);
    }
  });
});
