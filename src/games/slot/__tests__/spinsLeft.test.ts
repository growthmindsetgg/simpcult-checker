import assert from "node:assert/strict";
import { test } from "node:test";
import { spinsWait } from "../ui/spinsLeft";

const at = Date.UTC(2026, 11, 25, 21, 45);
const MIN = 60_000;

test("spins left: no wait", () => {
  assert.equal(spinsWait({ hour: 1, day: 900 }, at), 0);
});

test("the hour's used up: until the next UTC hour; the day's: until the next UTC day", () => {
  assert.equal(spinsWait({ hour: 0, day: 900 }, at), 15 * MIN);
  assert.equal(spinsWait({ hour: 12, day: 0 }, at), 135 * MIN);
  assert.equal(spinsWait({ hour: 0, day: 0 }, at), 135 * MIN);
});

test("a wait the server gave goes first", () => {
  assert.equal(spinsWait({ hour: 0, day: 0, waitMs: 90_000 }, at), 90_000);
});
