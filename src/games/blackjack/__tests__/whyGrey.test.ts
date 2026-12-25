import assert from "node:assert/strict";
import { test } from "node:test";
import { act, deal, SUITS, RANKS, type Round } from "../engine";
import { redact } from "../view";
import { whyGrey } from "../ui/whyGrey";

const shoeOf = (text: string) => {
  const ids = text.split(" ").map((c) => RANKS.indexOf(c[0]) + 13 * SUITS.indexOf(c[1]));
  return { at: (i: number) => ids[i] };
};
// dealt: you, dealer, you, dealer, then the draws
const round = (text: string, moves: Parameters<typeof act>[2][] = []): Round => {
  const shoe = shoeOf(text);
  return moves.reduce((r, m) => act(shoe, r, m), deal(shoe, 50));
};
const why = (text: string, balance = 1000, moves: Parameters<typeof act>[2][] = []) => whyGrey(redact(round(text, moves)), balance);

test("nothing to say while Double and Split are both open, or once the hand is over", () => {
  assert.equal(why("8S 6D 8H TC 2C"), "");
  assert.equal(why("TS 6D 9H TC 5C", 1000, ["stand"]), "");
});

test("the rules: cards that don't match, a third card, a second split", () => {
  assert.equal(why("8S 6D 5H TC 2C"), "Split needs two cards of the same value.");
  assert.equal(why("8S 6D 2H TC 2C", 1000, ["hit"]), "Double and Split are for your first two cards.");
  assert.equal(why("8S 6D 8H TC 2C 3C", 1000, ["split"]), "A hand can be split once.");
});

test("a stake the player can't match comes first", () => {
  assert.equal(why("8S 6D 8H TC 2C", 20), "Double and Split need 50 more. You have 20.");
  assert.equal(why("8S 6D 5H TC 2C", 20), "Double needs 50 more. You have 20.");
  assert.equal(why("8S 6D 8H TC 2C", 50), "");
});
