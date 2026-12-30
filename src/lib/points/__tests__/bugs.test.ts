import test from "node:test";
import assert from "node:assert/strict";
import { freshStores } from "@/lib/server/__tests__/harness";

const { reportBug, bugFingerprint } = await import("../bugs");
const { approve, reject, adminPile, BUG_QUEUE } = await import("../submissions");
const { getBalance } = await import("../ledger");
const { store } = await import("../store");
const { BUG_REWARD, BUG_DAY_MAX } = await import("../bugRules");

const A = "0x" + "a1".repeat(20);
const B = "0x" + "b2".repeat(20);
const report = (n: number) => ({ where: "Roulette", what: `The wheel stopped turning after my spin number ${n}.`, link: "https://example.com/x" });

test("a report waits for an admin and pays exactly 10,000, once", async () => {
  freshStores();
  const s = await reportBug(A, report(1));
  assert.equal(s.status, "pending");
  assert.deepEqual((await adminPile()).alpha.map((x) => x.id), [s.id]);
  assert.equal(await getBalance(A), 0, "nothing before someone checks it");
  await assert.rejects(approve(s.id, { by: B, amount: 20_000 }), /between/);
  await assert.rejects(approve(s.id, { by: B, double: true }), /flat/);
  const done = await approve(s.id, { by: B });
  assert.equal(done.reward, BUG_REWARD);
  assert.equal(await getBalance(A), 10_000);
  await assert.rejects(approve(s.id, { by: B }), /already/);
  assert.equal(await getBalance(A), 10_000);
  assert.equal(await store().zcard(BUG_QUEUE), 0);
});

test("limits: duplicates, the day's number, length, markup and links", async () => {
  freshStores();
  const first = await reportBug(A, report(1));
  await assert.rejects(reportBug(B, { where: "roulette", what: "THE WHEEL stopped   turning after my spin number 1!" }), /already been reported/);
  assert.equal(bugFingerprint("A b", "c, d"), bugFingerprint("a  B", "C d!"));
  await assert.rejects(reportBug(B, { where: "x", what: report(9).what }), /where/);
  await assert.rejects(reportBug(B, { where: "Slot", what: "short" }), /what happened/);
  await assert.rejects(reportBug(B, { where: "Slot", what: "<script>alert(1)</script> and more words here" }), /no html/);
  await assert.rejects(reportBug(B, { ...report(8), link: "javascript:alert(1)" }), /https/);
  for (let n = 2; n <= BUG_DAY_MAX; n++) await reportBug(A, report(n));
  await assert.rejects(reportBug(A, report(20)), /waiting/);
  await reject(first.id, { by: B });
  await assert.rejects(reportBug(A, report(21)), /Daily limit/);
  assert.equal(await getBalance(A), 0);
});
