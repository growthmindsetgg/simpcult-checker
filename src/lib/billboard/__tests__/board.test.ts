import assert from "node:assert/strict";
import test from "node:test";
import { readNews } from "@/lib/news/client";
import { balance, fit, wrap } from "../paint";
import { Rotation, SHOW_MS, WIPE_MS } from "../rotation";

/** a face where every letter is half as wide as it is high */
const width = (s: string, size = 2) => [...s].length * size * 0.5;

test("wrap: no line is wider than the board, and no word is lost", () => {
  const text = "Monad client v0.17.1 released for every validator on the network";
  const lines = wrap(text, 20, width);
  assert.ok(lines.every((l) => width(l) <= 20));
  assert.equal(lines.join(" "), text);
  assert.deepEqual(wrap("", 20, width), []);
});

test("wrap: a word too long for a line is broken, and a board too narrow for a letter still ends", () => {
  const lines = wrap(`a ${"x".repeat(45)} b`, 20, width);
  assert.ok(lines.every((l) => width(l) <= 20));
  assert.equal(lines.join("").replaceAll(" ", ""), `a${"x".repeat(45)}b`);
  assert.ok(wrap("abc def", 0.1, width).length > 0);
});

test("balance: same number of lines, none left with one short word", () => {
  const text = "MON $0.00857, up 5.6% in 24 h";
  assert.equal(wrap(text, 28, width).at(-1), "h");
  assert.deepEqual(balance(text, 28, width), ["MON $0.00857,", "up 5.6% in 24 h"]);
  assert.deepEqual(balance("One line", 28, width), ["One line"]);
});

test("fit: as big as the box allows, never over it, and cut only at the smallest size", () => {
  const short = fit("Hi", 400, 100, 80, 20, width);
  assert.deepEqual(short, { size: 80, lines: ["Hi"] });
  const long = fit("word ".repeat(18).trim(), 400, 100, 80, 20, width);
  assert.ok(long.size < 80 && long.lines.length * long.size * 1.02 <= 100);
  const over = fit("word ".repeat(200).trim(), 400, 100, 80, 20, width);
  assert.equal(over.size, 20);
  assert.equal(over.lines.length, 4);
  assert.ok(over.lines.at(-1)!.endsWith("…"));
  assert.ok(over.lines.every((l) => width(l, 20) <= 400));
});

const items = ["a", "b", "c"].map((id) => ({ id, title: `line ${id}` }));

test("rotation: one line at a time, painted before it shows, nothing painted while it moves", () => {
  const r = new Rotation<(typeof items)[number]>();
  const first = r.step(0, items);
  assert.deepEqual(first, { front: 0, wipe: 1, paint: [{ side: 0, item: items[0] }, { side: 1, item: items[1] }] });
  assert.deepEqual(r.step(100, items).paint, []);
  assert.deepEqual(r.step(SHOW_MS, items), { front: 1, wipe: 0, paint: [] });
  const half = r.step(SHOW_MS + WIPE_MS / 2, items);
  assert.equal(half.wipe, 0.5);
  assert.deepEqual(half.paint, []);
  assert.deepEqual(r.step(SHOW_MS + WIPE_MS, items), { front: 1, wipe: 1, paint: [{ side: 0, item: items[2] }] });
});

test("rotation: two screens opened at different times show the same line", () => {
  const early = new Rotation<(typeof items)[number]>();
  const late = new Rotation<(typeof items)[number]>();
  const shown = (r: typeof early, now: number, sides: (string | undefined)[]) => {
    const t = r.step(now, items);
    for (const p of t.paint) sides[p.side] = p.item.id;
    return t.wipe === 1 ? sides[t.front] : undefined;
  };
  const a: string[] = [];
  const b: string[] = [];
  for (let now = 0; now < SHOW_MS * 7; now += 100) {
    const x = shown(early, now, a);
    if (now < SHOW_MS * 2.5) continue;
    const y = shown(late, now, b);
    if (x && y) assert.equal(x, y, `at ${now}`);
  }
});

test("rotation: held, it stays; let go, it moves on; cut, it does not wipe", () => {
  const r = new Rotation<(typeof items)[number]>();
  r.step(0, items);
  assert.equal(r.step(SHOW_MS + 1, items, true).front, 0);
  assert.equal(r.step(SHOW_MS + 2, items, false, true).wipe, 1);
  assert.equal(r.step(SHOW_MS + 3, items).front, 1);
});

test("rotation: a new list, one line, no lines and a clock set back", () => {
  const r = new Rotation<(typeof items)[number]>();
  assert.deepEqual(r.step(0, []).paint, []);
  r.step(0, items);
  // the list changes under it: what shows stays, what comes next is the new list's
  const other = [{ id: "x", title: "x" }, { id: "y", title: "y" }];
  assert.deepEqual(r.step(10, other), { front: 0, wipe: 1, paint: [{ side: 1, item: other[1] }] });
  const one = new Rotation<(typeof items)[number]>();
  one.step(0, [items[0]]);
  assert.equal(one.step(SHOW_MS * 3, [items[0]]).wipe, 1);
  const back = new Rotation<(typeof items)[number]>();
  back.step(SHOW_MS * 5, items);
  back.step(SHOW_MS * 6, items);
  const t = back.step(SHOW_MS, items);
  assert.deepEqual(t.paint.map((p) => p.item.id), ["b"], "it goes on to the line for the time it is now");
  assert.equal(t.front, 0);
});

test("rotation: repaint puts both sides up again", () => {
  const r = new Rotation<(typeof items)[number]>();
  r.step(0, items);
  r.repaint();
  assert.deepEqual(r.step(1, items).paint.map((p) => p.item.id), ["a", "b"]);
});

test("the browser takes only well-formed lines with an https address or a path on this site", () => {
  const ok = { id: "1", kind: "news", title: "t", source: "s", url: "https://monad.xyz/blog" };
  const site = { ...ok, id: "2", kind: "house", url: "/games" };
  const bad = [{ ...ok, url: "javascript:alert(1)" }, { ...ok, url: "//evil.example" }, { ...ok, url: "http://monad.xyz" }, { ...ok, title: "" }, { ...ok, title: 5 }, { ...ok, kind: "other" }, null, "x"];
  assert.deepEqual(readNews({ items: [ok, ...bad, site] }), [ok, site]);
  for (const junk of [null, undefined, 5, "x", {}, { items: "x" }]) assert.deepEqual(readNews(junk), []);
});
