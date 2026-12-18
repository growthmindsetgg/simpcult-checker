/** The points engine's pure helpers: the on-chain claim tree, the game week, and the X-post text rules. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Hex } from "viem";
import { MerkleTree, leafHash, verifyProof } from "../merkle";
import { gameWeekId } from "../ledger";
import { previousWeek, weekEndMs, weekStartMs } from "../gameweek";
import { decodeEntities, hasKeyword, hasSimp, oembedText } from "../xtext";

const acct = (i: number) => `0x${(i + 1).toString(16).padStart(40, "0")}` as Hex;

describe("merkle claim tree", () => {
  it("every leaf's proof verifies against the root, for odd and even sizes", () => {
    for (const size of [1, 2, 3, 4, 5, 8, 13]) {
      const leaves = Array.from({ length: size }, (_, i) => leafHash(acct(i), 1n, BigInt(100 * (i + 1))));
      const t = new MerkleTree(leaves);
      for (const l of leaves) assert.ok(verifyProof(t.proof(l), t.root, l), `size ${size}`);
      assert.equal(new MerkleTree([...leaves].reverse()).root, t.root, "order of insertion does not matter");
    }
  });

  it("a changed amount, season or account does not verify", () => {
    const leaves = Array.from({ length: 6 }, (_, i) => leafHash(acct(i), 2n, 500n));
    const t = new MerkleTree(leaves);
    const p = t.proof(leaves[3]);
    assert.ok(!verifyProof(p, t.root, leafHash(acct(3), 2n, 501n)));
    assert.ok(!verifyProof(p, t.root, leafHash(acct(3), 3n, 500n)));
    assert.ok(!verifyProof(p, t.root, leafHash(acct(9), 2n, 500n)));
    assert.equal(leafHash(acct(3).toUpperCase().replace("0X", "0x") as Hex, 2n, 500n), leaves[3], "addresses are case-insensitive");
    assert.throws(() => new MerkleTree([]));
    assert.throws(() => t.proof(leafHash(acct(99), 2n, 1n)));
  });
});

describe("game weeks", () => {
  it("a week runs Monday 00:00 UTC to the next Monday", () => {
    assert.equal(gameWeekId(Date.UTC(2026, 11, 14, 0, 0, 0)), "2026-12-14"); // Monday
    assert.equal(gameWeekId(Date.UTC(2026, 11, 20, 23, 59, 59, 999)), "2026-12-14"); // Sunday
    assert.equal(gameWeekId(Date.UTC(2026, 11, 21, 0, 0, 0)), "2026-12-21");
    assert.equal(gameWeekId(Date.UTC(2027, 0, 2, 12)), "2026-12-28", "across the new year");
    assert.equal(weekEndMs("2026-12-14") - weekStartMs("2026-12-14"), 7 * 86_400_000);
    assert.equal(previousWeek("2026-12-14"), "2026-12-07");
    assert.equal(gameWeekId(weekEndMs("2026-12-14")), "2026-12-21");
  });
});

describe("X post text", () => {
  it("'simp' counts as a word or a word start, never inside 'simple'", () => {
    for (const s of ["simp", "Simps", "SIMPING", "simpcult", "$simp", "#SimpCult", "@monadsimpcult", "simp.", "𝐬𝐢𝐦𝐩"]) assert.ok(hasSimp(s), s);
    for (const s of ["simple", "simply", "simplify", "gimp", "asimp", "oversimp", "x_simp", ""]) assert.ok(!hasSimp(s), s);
  });

  it("keywords match whole words with common endings", () => {
    assert.ok(hasKeyword("new Seasons start", ["season"]));
    assert.ok(hasKeyword("season.", ["season"]));
    assert.ok(!hasKeyword("preseasonal", ["season"]));
  });

  it("oEmbed text keeps only the post's first paragraph, decoded", () => {
    assert.equal(decodeEntities("a &amp; b &#x1F600; &#65; &bogus;"), "a & b 😀 A &bogus;");
    assert.equal(decodeEntities("&#0; &#x110000;"), "&#0; &#x110000;");
    const html = '<blockquote><p lang="en">gm <a href="https://x.com/hashtag/simp">#simp</a><br>cult &amp; co</p>&mdash; Name (@h) <a href="#">Dec 1</a></blockquote>';
    assert.equal(oembedText(html), "gm #simp\ncult & co");
    assert.equal(oembedText("<div>no paragraph</div>"), "");
  });
});
