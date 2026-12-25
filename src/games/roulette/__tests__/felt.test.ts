import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SPOTS } from "../bets";
import { BOARD_SPOTS } from "../ui/boardGeometry";

// How a finger bets: a tap on a number is that number, and the bets on the lines between numbers
// come from holding one of them (Board.tsx's Picker). Points ride on it, so both halves are held here.

const css = readFileSync("src/games/roulette/ui/roulette.module.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const board = readFileSync("src/games/roulette/ui/Board.tsx", "utf8");

test("on a touch screen the lines between numbers don't take a tap, unless a chip is there or chips are being taken back", () => {
  assert.ok(css.includes("@media (pointer: coarse) { .room:not([data-removing]) .zone:not([data-chips]) { pointer-events: none; } }"));
});

test("a mouse keeps the lines: nothing else switches them off", () => {
  const off = [...css.matchAll(/([^{}]*\.zone(?![\w-])[^{}]*)\{[^{}]*pointer-events: none/g)].map((m) => m[1].trim());
  // `::before` and the chip on a line are drawings, not targets
  assert.deepEqual(
    off.filter((s) => !/::before|::after|\.chipStack/.test(s)),
    [".room:not([data-removing]) .zone:not([data-chips])"],
  );
});

test("every bet on a line is on the list of each number it covers", () => {
  const inside = new Set([...board.match(/const INSIDE = new Set\(\[([^\]]*)\]\)/)![1].matchAll(/"(\w+)"/g)].map((m) => m[1]));
  const lines = BOARD_SPOTS.filter((s) => s.shape.type !== "cell");
  assert.ok(lines.length > 100);
  for (const s of lines) {
    assert.ok(inside.has(s.kind), `${s.key} can't be reached by holding a number`);
    assert.ok(SPOTS.get(s.key)!.numbers.length > 1, s.key);
  }
  assert.match(board, /INSIDE\.has\(p\.kind\) && p\.spec\.numbers\.includes\(picker\)/);
});
