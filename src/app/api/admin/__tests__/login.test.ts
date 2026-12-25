import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";
import { jar, send } from "@/lib/server/__tests__/browser";
import type { Address } from "viem";

/** The admin side's doors: the password, the wallet, and what each of them opens. */
const { POST: login } = await import("../login/route");
const { GET: role } = await import("../role/route");
const { GET: users } = await import("../users/route");
const { requireAdmin } = await import("@/lib/points/admin");
const { ADMIN_COOKIE } = await import("@/lib/server/adminpass");
const { encodeSession, SESSION_COOKIE } = await import("@/lib/server/session");

const LONG = "a long enough test password";
const ADMIN = wallet(0xad) as Address;
const HOUR = 3_600_000;
const enter = (password: string, ip?: string) => login(send("/api/admin/login", { password }, ip));
const signIn = (address: Address, method: "siwe" | "tx" = "siwe", ago = 0) => {
  const now = Date.now;
  Date.now = () => now() - ago;
  try {
    jar.set(SESSION_COOKIE, encodeSession({ address, method, balance: 0 }));
  } finally {
    Date.now = now;
  }
};
const isAdminHere = async () => ((await (await role()).json()) as { admin: boolean }).admin;

const before = { ADMIN_PASSWORD: process.env.ADMIN_PASSWORD, POINTS_ADMINS: process.env.POINTS_ADMINS };
const { warn, log } = console;
let stores = freshStores();
beforeEach(() => {
  stores = freshStores();
  jar.clear();
  globalThis.__simpRlBlocked?.clear();
  globalThis.__simpRlLocal?.clear();
  process.env.ADMIN_PASSWORD = LONG;
  process.env.POINTS_ADMINS = ` ${ADMIN.toUpperCase().replace("0X", "0x")}, `;
  console.warn = console.log = () => {};
});
afterEach(() => {
  Object.assign(console, { warn, log });
  for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k];
    else process.env[k] = v;
});

describe("the password", () => {
  it("opens the admin side, and five tries in a quarter of an hour are one visitor's share", async () => {
    for (let i = 0; i < 4; i++) assert.equal((await enter("not it", "192.0.2.5")).status, 401);
    assert.equal((await enter(LONG, "192.0.2.5")).status, 200);
    assert.ok(jar.get(ADMIN_COOKIE));
    assert.equal(await isAdminHere(), true);
    assert.equal((await enter(LONG, "192.0.2.5")).status, 429);
  });

  it("many visitors' wrong tries don't close it for the owner when it is long, and do when it is short", async () => {
    const strangers = async () => {
      for (let i = 0; i < 60; i++) await enter("not it", `198.51.100.${i}`);
    };
    await strangers();
    assert.equal((await enter(LONG)).status, 200);
    process.env.ADMIN_PASSWORD = "short one";
    stores = freshStores();
    globalThis.__simpRlBlocked?.clear();
    assert.equal((await enter("short one")).status, 200, "a short password works");
    await strangers();
    assert.equal((await enter("short one", "192.0.2.6")).status, 429);
  });

  it("its count is one the database stores; while that refuses everything a short one waits", async () => {
    process.env.ADMIN_PASSWORD = "short one";
    await enter("not it");
    assert.equal((await stores.kv.keys("rlk:admin-login:")).length, 2);
    stores.kv.incr = async () => Promise.reject(new Error("ERR max requests limit exceeded. Limit: 500000"));
    const r = await enter("short one");
    assert.equal(r.status, 503);
    assert.match(((await r.json()) as { error: string }).error, /admin wallet/);
    assert.equal(jar.get(ADMIN_COOKIE), undefined);
    signIn(ADMIN);
    assert.equal(await isAdminHere(), true, "the wallet's door doesn't need the database");
  });

  it("while the database refuses everything a long one still opens it, with no wallet listed too, five tries as always", async () => {
    process.env.POINTS_ADMINS = "";
    stores.kv.incr = async () => Promise.reject(new Error("ERR max requests limit exceeded. Limit: 500000"));
    for (let i = 0; i < 4; i++) assert.equal((await enter("not it", "192.0.2.7")).status, 401);
    assert.equal((await enter(LONG, "192.0.2.7")).status, 200);
    assert.equal(await isAdminHere(), true);
    assert.equal((await enter(LONG, "192.0.2.7")).status, 429);
  });
});

describe("the wallet", () => {
  it("opens the admin side for 12 hours from its own sign-in", async () => {
    signIn(ADMIN, "siwe", 11.9 * HOUR);
    assert.deepEqual(await requireAdmin(), { address: ADMIN, via: "wallet" });
    signIn(ADMIN, "siwe", 12.1 * HOUR);
    assert.equal(await isAdminHere(), false);
    const r = await users(send("/api/admin/users"));
    assert.equal(r.status, 403);
    const b = (await r.json()) as { code: string; error: string };
    assert.equal(b.code, "siwe_required", "the page then says to sign out and sign again");
    assert.match(b.error, /12 hours/);
  });

  it("only with a signature, and only when it is listed", async () => {
    await assert.rejects(requireAdmin(), { status: 401 });
    signIn(ADMIN, "tx");
    await assert.rejects(requireAdmin(), { status: 403, code: "siwe_required" });
    signIn(wallet(7) as Address);
    await assert.rejects(requireAdmin(), { status: 403, code: "not_admin" });
  });
});

describe("what can't be taken back", () => {
  it("asks for the wallet where one is listed; the password keeps everything else", async () => {
    await enter(LONG);
    assert.deepEqual(await requireAdmin(), { address: "password", via: "password" });
    await assert.rejects(requireAdmin({ wallet: true }), { status: 403, message: "sign in with an admin wallet to do this" });
    signIn(ADMIN);
    assert.deepEqual(await requireAdmin({ wallet: true }), { address: ADMIN, via: "wallet" }, "both: the wallet counts");
    signIn(ADMIN, "siwe", 13 * HOUR);
    await assert.rejects(requireAdmin({ wallet: true }), { status: 403 });
    assert.equal((await requireAdmin()).via, "password");
  });

  it("with no wallet listed the password does it all", async () => {
    for (const none of ["", " , ", "0x12, soon"]) {
      process.env.POINTS_ADMINS = none;
      globalThis.__simpRlBlocked?.clear();
      await enter(LONG);
      assert.equal((await requireAdmin({ wallet: true })).via, "password");
    }
  });
});
