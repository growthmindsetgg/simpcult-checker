import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { BOOST } from "../live/boost";
import { LIVE, liveLineup, liveScriptVersion } from "../live/schedule";
import { scriptFor, sha256Hex, winnerFor } from "../fair";
import { fightPlan, showDuration } from "../ui/timeline";
import type { FightScriptV3 } from "../engine";
import { boostEnvelope, boostStage } from "../ui/three/boost/store";
import { hitsBetween, landedHits } from "../ui/three/boost/hits";

/**
 * The power boost on stage (v0.6, ui/three/boost): when a boost plays on each screen, how strong
 * it is over its few seconds, and the moments its bigger hit sparks go off (the boosted fighter's
 * own landed blows, read off the fight's script: the show itself never changes).
 */

describe("boost on stage", () => {
  it("plays from its own moment when seen in time, from arrival when late, and not at all when stale", () => {
    const at = 1_000_000;
    const perf = 50_000;
    const base = { name: "0xaaaa…aaaa", fighter: "Spike", mine: false };
    const fresh = boostStage.set(
      "chog-fight",
      800,
      [
        { ...base, pick: 0, at },
        { ...base, pick: 1, at: at - 8_000 },
        { ...base, pick: 0, at: at - BOOST.staleMs - 1 },
      ],
      at + 400,
      perf,
    );
    const [inTime, late, stale] = boostStage.get().items;
    assert.equal(inTime.start, perf - 400, "in sync with everyone");
    assert.equal(late.start, perf - BOOST.syncMs, "late: from (nearly) now, so it still plays in full");
    assert.equal(stale.start, -1, "a reload long after: never plays");
    assert.equal(fresh.length, 2, "two new boosts to cheer");
    // the same list again keeps every start (a poll doesn't restart a boost)
    assert.equal(boostStage.set("chog-fight", 800, [{ ...base, pick: 0, at }], at + 3_000, perf + 3_000).length, 0);
    assert.equal(boostStage.get().items[0].start, perf - 400);
    // a new round starts clean
    boostStage.set("chog-fight", 801, [], at + 300_000, perf + 300_000);
    assert.deepEqual(boostStage.get().items, []);
    boostStage.clear();
  });

  it("ramps up, holds and fades over BOOST.fxMs; the strongest boost on a fighter wins", () => {
    assert.equal(boostEnvelope(-1), 0);
    assert.equal(boostEnvelope(0), 0);
    assert.equal(boostEnvelope(350), 1);
    assert.equal(boostEnvelope(BOOST.fxMs / 2), 1);
    assert.ok(boostEnvelope(BOOST.fxMs - 600) < 1 && boostEnvelope(BOOST.fxMs - 600) > 0);
    assert.equal(boostEnvelope(BOOST.fxMs), 0);
    boostStage.set("moncock-fight", 5, [{ name: "x", fighter: "Plume", mine: true, pick: 1, at: 10_000 }], 10_000, 1_000);
    assert.equal(boostStage.levelOn(1, 1_000 + 2_000, "moncock-fight").k, 1);
    assert.equal(boostStage.levelOn(0, 1_000 + 2_000, "moncock-fight").k, 0, "the other corner is untouched");
    assert.equal(boostStage.levelOn(1, 1_000 + 2_000, "chog-fight").k, 0, "another game's scene ignores it");
    assert.equal(boostStage.levelOn(1, 1_000 + BOOST.fxMs + 1, "moncock-fight").k, 0);
    assert.equal(boostStage.playing(1_000 + 2_000).length, 1);
    boostStage.clear();
  });

  it("sparks on the boosted fighter's own landed blows, at their contact moments", async () => {
    const slot = 800;
    const seed = createHmac("sha256", "boost-stage-test").update(`${LIVE.tag}:chog-fight:${slot}`).digest("hex");
    const hash = await sha256Hex(seed);
    const lineup = liveLineup("chog-fight", slot, hash);
    const client = `live-chog-fight-${slot}`;
    const winner = await winnerFor("chog-fight", lineup, seed, client, slot);
    const script = (await scriptFor("chog-fight", lineup, winner, seed, client, slot, liveScriptVersion("chog-fight", slot))) as FightScriptV3;
    const hits = landedHits(script);
    assert.ok(hits.length > 0, "a fight has landed blows");
    assert.equal(landedHits(script), hits, "cached per script");
    const plan = fightPlan(script);
    const total = showDuration(script);
    for (const h of hits) {
      assert.ok(h.by === 0 || h.by === 1);
      assert.ok(h.hit >= 0 && h.hit <= total);
      assert.ok(plan.events.some((e) => e.hit === h.hit && "by" in e && e.by === h.by), "every spark is a blow the fight already lands");
    }
    for (let i = 1; i < hits.length; i++) assert.ok(hits[i].hit >= hits[i - 1].hit, "in show order");
    const mid = hits[Math.floor(hits.length / 2)];
    const got = hitsBetween(hits, mid.by, mid.hit - 1, mid.hit);
    assert.ok(got.some((h) => h.hit === mid.hit));
    assert.ok(hitsBetween(hits, mid.by, mid.hit, mid.hit).length === 0, "an empty span has none");
    assert.ok(hitsBetween(hits, 1 - mid.by, 0, total).every((h) => h.by === 1 - mid.by), "only the boosted fighter's");
    assert.deepEqual(landedHits(null), []);
  });
});
