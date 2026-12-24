import assert from "node:assert/strict";
import { test } from "node:test";
import { clean, cleanText } from "../text";

test("characters nobody sees, or that turn words around, are taken out", () => {
  assert.equal(clean("US\u202eDC\u200b\n\u0007"), "USDC");
  assert.equal(cleanText("Pay \u202e001\u202c\u0000\nthen\tstop"), "Pay 001\nthen\tstop");
});

test("ordinary text and emoji stay as they are", () => {
  const text = "Zahlt 5 MON an José 👩\u200d🎨 — ✅\n日本語 العربية";
  assert.equal(cleanText(text), text);
});
