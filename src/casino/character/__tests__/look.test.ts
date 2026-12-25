import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FOUNDER_MASKS } from "../founders/founderMasks";
import { DEFAULT_LOOK, MASKS, TEES, keoneLook, parseLook, sameLook } from "../look";

describe("Keone's look (the home hero's customiser)", () => {
  it("offers the seven tees, the five allowed people and our own Emo, plain black and no mask by default", () => {
    assert.deepEqual(
      TEES.map((t) => t.id),
      ["plain", "simp", "monad", "r3tard", "skrumpeys", "chog", "molandak"],
    );
    assert.deepEqual(
      MASKS.map((m) => m.id),
      ["none", "keone", "james", "eunice", "bill", "wrichkid", "emo"],
    );
    assert.deepEqual(DEFAULT_LOOK, { tee: "plain", mask: "none" });
  });

  it("reads back what it stored, and anything unknown or broken falls back slot by slot", () => {
    assert.deepEqual(parseLook(JSON.stringify({ tee: "chog", mask: "james" })), { tee: "chog", mask: "james" });
    assert.deepEqual(parseLook(JSON.stringify({ tee: "chog", mask: "tunez" })), { tee: "chog", mask: "none" }); // retired in v0.8
    assert.deepEqual(parseLook(JSON.stringify({ tee: "chog", mask: "darth" })), { tee: "chog", mask: "none" });
    assert.deepEqual(parseLook(JSON.stringify({ tee: 7, mask: "bill" })), { tee: "plain", mask: "bill" });
    for (const junk of [null, undefined, "", "{", "[]", "null", "42", '"chog"']) assert.equal(parseLook(junk), DEFAULT_LOOK);
    assert.ok(sameLook(parseLook('{"tee":"plain","mask":"none"}'), DEFAULT_LOOK));
  });

  it("keeps every look saved before Emo was added, and saves Emo the same way", () => {
    for (const mask of ["none", "keone", "james", "eunice", "bill", "wrichkid"]) {
      for (const { id: tee } of TEES) assert.deepEqual(parseLook(`{"tee":"${tee}","mask":"${mask}"}`), { tee, mask });
    }
    assert.deepEqual(parseLook(JSON.stringify({ tee: "monad", mask: "emo" })), { tee: "monad", mask: "emo" });
    assert.deepEqual(parseLook('{"tee":"plain","mask":"EMO"}'), DEFAULT_LOOK); // ids are exact
  });

  it("has a 3D mask for every mask on offer", () => {
    assert.deepEqual(
      FOUNDER_MASKS.map((m) => ({ id: m.id, label: m.label })),
      MASKS.filter((m) => m.id !== "none").map((m) => ({ id: m.id, label: m.label })),
    );
  });

  it("without a browser (the server render) it is the default look and setting it doesn't throw", () => {
    assert.equal(keoneLook.server(), DEFAULT_LOOK);
    assert.equal(keoneLook.get(), DEFAULT_LOOK);
    let calls = 0;
    const off = keoneLook.subscribe(() => calls++);
    keoneLook.set({ tee: "monad" });
    assert.deepEqual(keoneLook.get(), { tee: "monad", mask: "none" });
    assert.equal(calls, 1);
    keoneLook.set({ tee: "monad" }); // no change, no notify
    assert.equal(calls, 1);
    keoneLook.set({ tee: "plain" });
    off();
    assert.equal(keoneLook.get(), DEFAULT_LOOK);
  });
});
