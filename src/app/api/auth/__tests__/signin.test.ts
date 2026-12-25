import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { hexToString, stringToHex, zeroAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage } from "viem/siwe";
import { freshStores } from "@/lib/server/__tests__/harness";
import { jar, send } from "@/lib/server/__tests__/browser";
import { oldSignInText, signInText } from "../signInText";

/** Signing in, both ways, from the code to the session: the real routes with a stand-in chain. */
const nonceRoute = await import("../nonce/route");
const { POST: verify } = await import("../verify/route");
const { POST: verifyTx } = await import("../verify-tx/route");
const { POST: logout } = await import("../logout/route");
const { publicClient } = await import("@/lib/server/chain");
const { ADMIN_COOKIE } = await import("@/lib/server/adminpass");
const { decodeSession, encodeSession, SESSION_COOKIE } = await import("@/lib/server/session");

const me = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const HASH = `0x${"ab".repeat(32)}`;

/** the transaction the chain shows */
let tx: { from: Address; to: Address; value: bigint; input: Hex };
Object.assign(publicClient, {
  // the signature contract knows no signature; an ordinary wallet's is checked by its own key
  call: async () => Promise.reject(new Error("no contract here")),
  readContract: async () => 0n,
  waitForTransactionReceipt: async () => ({ status: "success", blockNumber: 1n }),
  getTransaction: async () => ({ chainId: 143, ...tx }),
  getBlock: async () => ({ timestamp: BigInt(Math.floor(Date.now() / 1000)) }),
});

type Code = { nonce: string; expiresAt: number; tx: { from: Address; to: Address; data: Hex } };
const codeFor = async (address?: string) =>
  (await (await (address ? nonceRoute.POST(send("/api/auth/nonce", { address })) : nonceRoute.GET(send("/api/auth/nonce")))).json()) as Code;
const messageFor = (address: Address, nonce: string) =>
  createSiweMessage({ address, chainId: 143, domain: "simpcult.com", nonce, uri: "https://simpcult.com", version: "1" });
const session = () => decodeSession(jar.get(SESSION_COOKIE)?.value);

let stores = freshStores();
beforeEach(() => {
  stores = freshStores();
  jar.clear();
  globalThis.__simpRlLocal?.clear();
});

describe("signing in with a signature", () => {
  it("a code costs the database nothing, a sign-in one mark, and works once", async () => {
    const { nonce } = await codeFor();
    assert.equal(stores.total(), 0);
    const cookies = new Map(jar.held);
    const message = messageFor(me.address, nonce);
    const body = { message, signature: await me.signMessage({ message }) };
    assert.equal((await verify(send("/api/auth/verify", body))).status, 200);
    assert.equal(session()?.address, me.address);
    assert.deepEqual(stores.kv.calls, { setnx: 1 });
    for (const [k, v] of cookies) jar.set(k, v);
    assert.equal((await verify(send("/api/auth/verify", body))).status, 401, "the same code again, cookie and all");
  });

  it("two requests at the same moment: one session", async () => {
    const { nonce } = await codeFor();
    const message = messageFor(me.address, nonce);
    const body = { message, signature: await me.signMessage({ message }) };
    const got = await Promise.all([1, 2, 3].map(async () => (await verify(send("/api/auth/verify", body))).status));
    assert.deepEqual(got.sort(), [200, 401, 401]);
  });

  it("a code from another browser doesn't work", async () => {
    const { nonce } = await codeFor();
    jar.clear();
    const message = messageFor(me.address, nonce);
    assert.equal((await verify(send("/api/auth/verify", { message, signature: await me.signMessage({ message }) }))).status, 401);
    assert.equal(stores.total(), 0);
  });

  it("a signature that isn't right leaves the code usable", async () => {
    const { nonce } = await codeFor();
    const message = messageFor(me.address, nonce);
    const wrong = await verify(send("/api/auth/verify", { message, signature: await other.signMessage({ message }) }));
    assert.notEqual(wrong.status, 200);
    assert.equal(session(), null);
    assert.equal((await verify(send("/api/auth/verify", { message, signature: await me.signMessage({ message }) }))).status, 200);
  });

  it("the zero address is nobody's", async () => {
    const { nonce } = await codeFor();
    const message = messageFor(zeroAddress, nonce);
    assert.equal((await verify(send("/api/auth/verify", { message, signature: `0x${"00".repeat(65)}` }))).status, 400);
    assert.equal(decodeSession(encodeSession({ address: zeroAddress, method: "siwe", balance: 0 })), null);
    assert.ok(decodeSession(encodeSession({ address: `0x${"0".repeat(39)}1`, method: "siwe", balance: 0 })));
  });
});

describe("signing in with a 0 MON transaction", () => {
  const mined = (input: string, from: Address = me.address) => (tx = { from, to: from, value: 0n, input: stringToHex(input) });
  const check = (nonce: string, address?: string) => verifyTx(send("/api/auth/verify-tx", { hash: HASH, nonce, ...(address ? { address } : {}) }));

  it("the data names the site and says what sending it does", async () => {
    const c = await codeFor(me.address);
    const said = hexToString(c.tx.data);
    assert.equal(said, signInText(c.nonce));
    assert.match(said, /^simpcult\.com sign-in\./);
    assert.ok(said.includes(c.nonce));
    mined(said);
    assert.equal((await check(c.nonce, me.address)).status, 200);
    assert.deepEqual([session()?.address, session()?.method], [me.address, "tx"]);
  });

  it("the shorter text from before, which named no site, doesn't sign in", async () => {
    const { nonce } = await codeFor(me.address);
    mined(oldSignInText(nonce));
    const r = await check(nonce, me.address);
    assert.equal(r.status, 400);
    assert.match(((await r.json()) as { error: string }).error, /Reload/);
    assert.equal(session(), null);
  });

  it("any other text doesn't", async () => {
    const { nonce } = await codeFor(me.address);
    for (const text of [nonce, `${signInText(nonce)} `, signInText("0".repeat(32)), ""]) {
      mined(text);
      assert.equal((await check(nonce)).status, 400, text);
    }
    assert.equal(session(), null);
  });

  it("a code belongs to the address it was made for", async () => {
    const { nonce } = await codeFor(me.address);
    mined(signInText(nonce), other.address);
    assert.equal((await check(nonce)).status, 400);
    assert.equal((await check(nonce, other.address)).status, 400);
    mined(signInText(nonce));
    assert.equal((await check(nonce)).status, 200, "and is still good there");
  });

  it("a code for signing isn't one for a transaction", async () => {
    const { nonce } = await codeFor();
    mined(signInText(nonce));
    assert.equal((await check(nonce, me.address)).status, 401);
  });
});

describe("made-up codes, and days the database is full", () => {
  it("a made-up cookie and code cost the database nothing", async () => {
    const real = stores.kv.get;
    let asked = 0;
    stores.kv.get = (async () => (asked++, null)) as typeof real;
    try {
      jar.set("simp_nonce", "c".repeat(64));
      const nonce = "5".repeat(32);
      assert.equal((await verifyTx(send("/api/auth/verify-tx", { hash: HASH, nonce, address: me.address }))).status, 401);
      assert.equal(asked, 0);
    } finally {
      stores.kv.get = real;
    }
  });

  it("a moment without an answer from the database doesn't cost the code of a transaction already sent", async () => {
    const { nonce } = await codeFor(me.address);
    tx = { from: me.address, to: me.address, value: 0n, input: stringToHex(signInText(nonce)) };
    const body = { hash: HASH, nonce, address: me.address };
    const real = stores.kv.setnx;
    stores.kv.setnx = async () => Promise.reject(new Error("fetch failed"));
    assert.equal((await verifyTx(send("/api/auth/verify-tx", body))).status, 502);
    assert.equal(session(), null);
    stores.kv.setnx = real;
    assert.equal((await verifyTx(send("/api/auth/verify-tx", body))).status, 200);
    assert.equal(session()?.address, me.address);
  });

  it("while the database refuses everything, a code still signs in, once", async () => {
    stores.kv.setnx = async () => Promise.reject(new Error("ERR max requests limit exceeded. Limit: 500000"));
    const { nonce } = await codeFor();
    const held = new Map(jar.held);
    const message = messageFor(me.address, nonce);
    const body = { message, signature: await me.signMessage({ message }) };
    assert.equal((await verify(send("/api/auth/verify", body))).status, 200);
    for (const [k, v] of held) jar.set(k, v);
    assert.equal((await verify(send("/api/auth/verify", body))).status, 401);
  });
});

it("signing out ends the wallet's session and the admin pass", async () => {
  jar.set(SESSION_COOKIE, "a session");
  jar.set(ADMIN_COOKIE, "a pass");
  assert.equal((await logout(send("/api/auth/logout", {}))).status, 200);
  assert.equal(jar.held.size, 0);
  assert.equal(jar.options.get(ADMIN_COOKIE)?.path, "/api/admin", "the path it was set with, or the browser keeps it");
});
