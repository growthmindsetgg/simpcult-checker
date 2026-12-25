/**
 * Styles must not find an element by the wording of its label: a copy change then moves things on
 * the page. (The radio button went back over the first roulette chip on phones when "simp radio"
 * became "Simp Radio".) Give the element a data- attribute and select that.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

const SRC = path.join(process.cwd(), "src");
const css = (fs.readdirSync(SRC, { recursive: true }) as string[]).filter((f) => f.endsWith(".css"));

test("no stylesheet selects by an aria-label, a title or an alt text", () => {
  assert.ok(css.length > 10, "found the stylesheets");
  const bad = css.filter((f) => /\[(aria-label|title|alt)[\^$*~|]?=/.test(fs.readFileSync(path.join(SRC, f), "utf8")));
  assert.deepEqual(bad, []);
});

test("the radio button carries the mark other parts find it by", () => {
  assert.match(fs.readFileSync(path.join(SRC, "components/SimpMusic.tsx"), "utf8"), /<button[^>]*\sdata-simp-radio\b/);
});
