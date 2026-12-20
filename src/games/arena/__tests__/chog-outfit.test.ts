/**
 * Chog Fight's fight kits (ui/three/chog/outfit.ts): the same fighter always wears the same kit,
 * every kit reads as its corner (a red or a blue, trimmed so the trim shows), the house roster
 * wears kits that fit its styles, and hashed fighters spread over the whole catalogue.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ARENA_GAMES } from "../config";
import { CHOG_WALKOUT, lookFor } from "../ui/three/looks";
import { BLUE, HOUSE_KIT, OUTFIT_STYLES, RED, TRIM_CONTRAST, bandText, contrast, cornerOfColor, outfitFor, outfitKey } from "../ui/three/chog/outfit";

const roster = ARENA_GAMES["chog-fight"].roster;
const staked = Array.from({ length: 400 }, (_, i) => ({ id: `staked-${i}-${(i * 2654435761) >>> 0}`, name: `Staked Fighter ${i}` }));
const ACCENTS = ["#f9a8d4", "#e5e7eb", "#fde68a", "#a7f3d0", "#c4b5fd", "#fca5a5", "#1d4ed8", "#c8102e", "#000000", "#ffffff", "#7c3aed", "#2563eb", "#e11d48"];

describe("Chog Fight: the fight kit", () => {
  it("is deterministic per fighter: the same kit every time, and the same cut in either corner", () => {
    for (const f of [...roster, ...staked.slice(0, 80)]) {
      for (const accent of ACCENTS.slice(0, 4)) {
        const a = outfitFor(f.id, f.name, 0, accent);
        assert.deepEqual(outfitFor(f.id, f.name, 0, accent), a);
        const b = outfitFor(f.id, f.name, 1, accent);
        for (const k of ["style", "bottoms", "hands", "stripe", "motif", "band", "number", "kneePads", "boots", "ankleWraps", "headband"] as const) assert.equal(b[k], a[k], `${f.id} ${k}`);
        // the same shade of its corner: crimson ↔ royal, scarlet ↔ navy …
        assert.equal(BLUE.indexOf(b.main as (typeof BLUE)[number]), RED.indexOf(a.main as (typeof RED)[number]));
      }
    }
  });

  it("always reads as red corner vs blue corner, the trim showing on the shade", () => {
    for (const f of [...roster, ...staked]) {
      for (const accent of ACCENTS) {
        for (const side of [0, 1] as const) {
          const o = outfitFor(f.id, f.name, side, accent);
          assert.equal(cornerOfColor(o.main), side, `${f.id} ${side}: ${o.main}`);
          assert.ok(contrast(o.trim, o.main) >= TRIM_CONTRAST, `${f.id} ${side}: trim ${o.trim} on ${o.main}`);
          // the trim is never the other corner's colour
          assert.notEqual(cornerOfColor(o.trim), 1 - side, `${f.id} ${side}: trim ${o.trim}`);
          // the kit's dark is the dark: boots and straps never take a corner
          assert.equal(cornerOfColor(o.kit), -1);
        }
      }
    }
  });

  it("dresses the house roster after its styles, every style on the card", () => {
    for (const f of roster) assert.ok(HOUSE_KIT[f.id], `${f.id} has no house kit`);
    const styles = new Set(roster.map((f) => outfitFor(f.id, f.name, 0, f.colors.accent).style));
    for (const s of OUTFIT_STYLES) assert.ok(styles.has(s), `no house ${s}`);
    const kit = (id: string) => outfitFor(id, roster.find((f) => f.id === id)!.name, 0, "#f9a8d4");
    assert.equal(kit("chog-iron").hands, "boxing");
    assert.equal(kit("chog-brick").style, "wrestler");
    assert.ok(kit("chog-brick").boots && kit("chog-brick").kneePads);
    assert.equal(kit("chog-velvet").bottoms, "singlet");
    assert.equal(kit("chog-spike").hands, "mma");
    assert.equal(kit("chog-blush").hands, "tape");
  });

  it("spreads hashed fighters over the whole catalogue, and never a combination that can't be worn", () => {
    const seen = { style: new Set<string>(), bottoms: new Set<string>(), hands: new Set<string>(), motif: new Set<string>(), stripe: new Set<string>() };
    const keys = new Set<string>();
    for (const f of staked) {
      const o = outfitFor(f.id, f.name, 0, "#f9a8d4");
      for (const k of Object.keys(seen) as (keyof typeof seen)[]) seen[k].add(o[k]);
      keys.add(outfitKey(o));
      assert.ok(o.number >= 1 && o.number <= 99);
      // ankle wraps go under nothing: never with boots over them
      assert.ok(!(o.ankleWraps && o.boots));
      // boxing gloves are for the boxers; a singlet is a wrestler's
      if (o.hands === "boxing") assert.equal(o.style, "boxer");
      if (o.bottoms === "singlet") assert.equal(o.style, "wrestler");
    }
    assert.deepEqual([...seen.style].sort(), [...OUTFIT_STYLES].sort());
    assert.deepEqual([...seen.bottoms].sort(), ["shorts", "singlet", "tights", "trunks"]);
    assert.deepEqual([...seen.hands].sort(), ["boxing", "mma", "tape"]);
    assert.deepEqual([...seen.motif].sort(), ["bolt", "checks", "flames", "plain", "stars"]);
    assert.deepEqual([...seen.stripe].sort(), ["double", "panel", "piping"]);
    // and they look different from each other
    assert.ok(keys.size > staked.length * 0.6, `${keys.size} distinct kits in ${staked.length}`);
  });

  it("letters the band with the name: upper case, at most 10 characters", () => {
    assert.equal(bandText("Iron Paw"), "IRON PAW");
    assert.equal(bandText("Sugar Rush"), "SUGAR RUSH");
    assert.equal(bandText("The Incredible Hulkster"), "INCREDIBLE");
    assert.equal(bandText("Supercalifragilistic"), "SUPERCALIF");
    assert.equal(bandText("💥"), "CHOG");
    for (const f of [...roster, ...staked]) {
      const b = outfitFor(f.id, f.name, 1, "#ffffff").band;
      assert.ok(b.length >= 1 && b.length <= 10 && b === b.toUpperCase(), b);
    }
  });

  it("walks out in a robe, a towel or a hoodie; the title belt is the favourite's, never a look's", () => {
    assert.equal(lookFor("chog-midnight").walkout, "hoodie");
    for (const f of [...roster, ...staked]) {
      const w = lookFor(f.id).walkout;
      assert.ok((CHOG_WALKOUT as readonly string[]).includes(w));
      assert.notEqual(w, "beltCarry", `${f.id} walks out with the belt`);
    }
    const hashed = new Set(staked.map((f) => lookFor(f.id).walkout));
    assert.deepEqual([...hashed].sort(), ["hoodie", "robe", "towel"]);
  });
});
