import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { T, type SceneCard, type TableScene } from "../../scene";
import { slotFor } from "../layout";
import { DEAL, DEALER, DISCARD, FLIP, MOUTH, dealerAt, makeDealerOut, type V3 } from "../dealerMoves";

const card = (key: string, owner: SceneCard["owner"], index: number, at: number, code: string | null = "AS", flipAt: number | null = null): SceneCard => ({
  key,
  code,
  owner,
  index,
  at,
  flipAt,
  sideways: false,
});
/** a hand as the game hook times it: you, dealer, you, dealer (hole), then the hole turns */
function dealtScene(t0: number): TableScene {
  return {
    round: 1,
    hands: 1,
    active: 0,
    cards: [
      card("p0", 0, 0, t0),
      card("d0", "dealer", 0, t0 + T.cadence),
      card("p1", 0, 1, t0 + 2 * T.cadence),
      card("d1", "dealer", 1, t0 + 3 * T.cadence, null, t0 + 3 * T.cadence + 2000),
    ],
    discard: null,
    stacks: [{ key: "b", hand: 0, kind: "bet", amount: 100, at: t0 - 200, leaveAt: null, leaveTo: null }],
    outcomes: [],
    outcomeAt: null,
  };
}
const d3 = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const s = DEALER.scale;
const shoulders = {
  l: { x: DEALER.x + 0.152 * s, y: DEALER.floorY + 0.902 * s, z: DEALER.z },
  r: { x: DEALER.x - 0.152 * s, y: DEALER.floorY + 0.902 * s, z: DEALER.z },
};
/** her arm (0.44 m built) at her scale, the IK's 12 % stretch and the lean's ~8 cm */
const REACH = 0.44 * s * 1.12 + 0.08;

describe("blackjack dealer: her hands follow the scene's own timestamps", () => {
  it("her left hand is at the shoe's mouth as each card leaves it, then follows it out", () => {
    const sc = dealtScene(10_000);
    const o = makeDealerOut();
    for (const c of sc.cards) {
      dealerAt(sc, c.at - 10, false, o);
      assert.ok(o.l.w > 0.99, `committed before ${c.key}`);
      assert.ok(d3(o.l, MOUTH) < 0.02, `at the mouth as ${c.key} leaves (${d3(o.l, MOUTH).toFixed(3)} m)`);
      const slot = slotFor(c.owner, c.index, sc.hands, c.sideways);
      const target = { x: slot.x, y: slot.y, z: slot.z };
      const before = d3(o.l, target);
      dealerAt(sc, c.at + DEAL.pitch, false, o);
      assert.ok(d3(o.l, target) < before - 0.02, `pitches toward ${c.key}'s spot`);
    }
    // well after the last card her hand is back on the ledge
    dealerAt(sc, sc.cards[3].at + DEAL.pitch + DEAL.settle + 5, false, o);
    assert.equal(o.l.w, 0);
  });

  it("her right hand is on the hole card while it turns", () => {
    const sc = dealtScene(0);
    const hole = sc.cards[3];
    const slot = slotFor("dealer", 1, 1, false);
    const o = makeDealerOut();
    for (let t = hole.flipAt!; t <= hole.flipAt! + T.flip; t += 20) {
      dealerAt(sc, t, false, o);
      assert.ok(o.r.w > 0.99, "committed through the flip");
      assert.ok(Math.hypot(o.r.x - slot.x, o.r.z - slot.z) < 0.05, "over the hole card");
    }
    dealerAt(sc, hole.flipAt! - FLIP.lead, false, o);
    assert.ok(o.r.w > 0.9, "there before it turns");
  });

  it("the sweep: her right hand carries the old cards to the discard holder", () => {
    const sc: TableScene = { ...dealtScene(0), cards: [], discard: { cards: dealtScene(-5000).cards, at: 20_000 } };
    const o = makeDealerOut();
    dealerAt(sc, 20_000 + T.sweep, false, o);
    assert.ok(o.r.w > 0.99);
    assert.ok(Math.hypot(o.r.x - DISCARD.x, o.r.z - DISCARD.z) < 0.02, "at the holder when the cards arrive");
    dealerAt(sc, 20_000 + T.sweep / 2, false, o);
    assert.ok(o.r.x > DISCARD.x + 0.05, "on the way there mid-sweep");
  });

  it("every target she commits to is within her reach, and every pose is finite", () => {
    const sc = dealtScene(1000);
    sc.discard = { cards: dealtScene(-4000).cards, at: 600 };
    sc.stacks.push({ key: "p", hand: 0, kind: "pay", amount: 150, at: 5000, leaveAt: null, leaveTo: null });
    sc.stacks[0].leaveAt = 6800;
    sc.stacks[0].leaveTo = "dealer";
    sc.outcomes = ["win"];
    sc.outcomeAt = 5000;
    const o = makeDealerOut();
    for (let t = 0; t < 9000; t += 7) {
      dealerAt(sc, t, false, o);
      for (const v of [o.l.x, o.l.y, o.l.z, o.r.x, o.r.y, o.r.z, o.look.x, o.look.y, o.look.z, o.glance]) assert.ok(Number.isFinite(v));
      if (o.l.w > 0.5) assert.ok(d3(o.l, shoulders.l) < REACH, `left within reach at ${t} (${d3(o.l, shoulders.l).toFixed(2)})`);
      if (o.r.w > 0.5) assert.ok(d3(o.r, shoulders.r) < REACH, `right within reach at ${t} (${d3(o.r, shoulders.r).toFixed(2)})`);
    }
  });

  it("is pure; a win gets a grin and a glance; reduced motion shrinks the moves and drops the glance", () => {
    const sc = dealtScene(0);
    sc.outcomes = ["blackjack"];
    sc.outcomeAt = 4000;
    const a = JSON.stringify(dealerAt(sc, 5000, false, makeDealerOut()));
    assert.equal(a, JSON.stringify(dealerAt(sc, 5000, false, makeDealerOut())));
    const o = dealerAt(sc, 5000, false, makeDealerOut());
    assert.equal(o.mouth, "grin");
    assert.ok(o.glance > 0.9);
    assert.equal(dealerAt(sc, 5000, true, makeDealerOut()).glance, 0);
    // quick: the pitch reaches far less of the way
    const full = dealerAt(sc, sc.cards[0].at + DEAL.pitch, false, makeDealerOut());
    const quick = dealerAt(sc, sc.cards[0].at + DEAL.pitch, true, makeDealerOut());
    assert.ok(d3(quick.l, MOUTH) < d3(full.l, MOUTH) * 0.5);
  });
});
