import test from "node:test";
import assert from "node:assert/strict";
import type { Hex } from "viem";
import { collect, forget, remember, unclaimed, type ClaimAnswer } from "@/lib/shop/settle";

/** A payment that was sent is never forgotten before it is handed over. */
const box = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) },
});
const TX = `0x${"ab".repeat(32)}` as Hex;
const done: ClaimAnswer = { status: "done", items: [{ product: "spoints", mon: 10, sPoints: 500 }], purse: { balance: 0, sPoints: 500 } };
const wait = async () => {};
const no = (status: number, code?: string) => Object.assign(new Error(`no ${status}`), { status, code });
const answers = (...list: (ClaimAnswer | Error)[]) => {
  const left = [...list];
  return async () => {
    const next = left.length > 1 ? left.shift()! : left[0];
    if (next instanceof Error) throw next;
    return next;
  };
};
const fresh = () => {
  box.clear();
  remember(TX, "0xABC", 5);
};

test("it waits through a slow chain and a broken line, then collects and forgets", async () => {
  fresh();
  assert.deepEqual(unclaimed(), [{ tx: TX, wallet: "0xabc", at: 5 }]);
  assert.deepEqual(await collect(TX, { ask: answers({ status: "pending" }, no(0), no(503), no(429), done), wait }), done);
  assert.deepEqual(unclaimed(), []);
});

test("out of tries: still written down for the next visit", async () => {
  fresh();
  assert.equal(await collect(TX, { ask: answers({ status: "pending" }), wait, tries: 3 }), null);
  assert.equal(unclaimed().length, 1);
});

test("signed out, the wrong wallet, a closed shop or a site in trouble keep it; a failed or unrelated transaction doesn't", async () => {
  for (const status of [400, 401, 403, 404, 409, 422]) {
    fresh();
    await assert.rejects(collect(TX, { ask: answers(no(status)), wait }));
    assert.equal(unclaimed().length, 1, `${status}`);
  }
  for (const [status, code] of [[404, "not_a_purchase"], [422, "failed_tx"]] as const) {
    fresh();
    await assert.rejects(collect(TX, { ask: answers(no(status, code)), wait }));
    assert.equal(unclaimed().length, 0, code);
  }
});

test("one line per payment, and rubbish in the box is no payment", () => {
  fresh();
  remember(TX, "0xABC", 6, "myadvert01");
  assert.deepEqual(unclaimed(), [{ tx: TX, wallet: "0xabc", at: 6, ref: "myadvert01" }]);
  forget(TX);
  for (const junk of ["", "{", "null", '{"tx":1}', '[null,1,{"tx":"0x12","wallet":"a","at":1}]']) {
    box.set("simp:shop:paid:v1", junk);
    assert.deepEqual(unclaimed(), []);
  }
});
