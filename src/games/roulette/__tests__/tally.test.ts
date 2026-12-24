import { test } from "node:test";
import assert from "node:assert/strict";
import { tally } from "../ui/tally";

const spins = (...pockets: number[]) => pockets.map((pocket) => ({ pocket }));

test("the tote board counts every spin once, by the wheel's own colours", () => {
  const t = tally(spins(0, 1, 2, 3, 4, 32));
  assert.deepEqual({ spins: t.spins, red: t.red, black: t.black, green: t.green }, { spins: 6, red: 3, black: 2, green: 1 });
  assert.equal(t.red + t.black + t.green, t.spins);
});

test("only numbers that came back are called repeats, most often first", () => {
  assert.deepEqual(tally(spins(5, 9, 17, 9, 17, 17, 8)).hot, [
    { n: 17, times: 3 },
    { n: 9, times: 2 },
  ]);
  assert.deepEqual(tally(spins(1, 2, 3)).hot, []);
});

test("a tie goes to the number seen last, and the board has room for three", () => {
  // newest first, as the page keeps them
  assert.deepEqual(
    tally(spins(4, 0, 11, 30, 30, 11, 0, 4)).hot.map((h) => h.n),
    [4, 0, 11],
  );
});

test("no spins yet: an empty board, and the list it reads is left alone", () => {
  assert.deepEqual(tally([]), { spins: 0, red: 0, black: 0, green: 0, hot: [] });
  const list = Object.freeze(spins(7, 7));
  assert.equal(tally(list).hot[0].times, 2);
});
