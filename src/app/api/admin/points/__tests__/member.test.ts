import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";
import { jar, send } from "@/lib/server/__tests__/browser";
import { chain, plugIn, plugOut } from "@/lib/points/__tests__/chain";
import type { Address } from "viem";

/** The admin's tools for one wallet, who may use which, and the nightly count. */
const member = await import("../member/route");
const grant = await import("../grant/route");
const holding = await import("../holding/route");
const queue = await import("../queue/route");
const stats = await import("../stats/route");
const recheck = await import("../../../cron/recheck/route");
const { POST: login } = await import("../../login/route");
const { encodeSession, SESSION_COOKIE } = await import("@/lib/server/session");
const { store } = await import("@/lib/points/store");
const { K } = await import("@/lib/points/keys");
const { seasonAt, seasonBounds } = await import("@/lib/points/config");
const { declareHandle } = await import("@/lib/server/telegram");
const { lastHoldingRun } = await import("@/lib/points/holding");

const LONG = "a long enough test password";
const CRON = "a cron secret for tests only";
const ADMIN = wallet(0xad) as Address;
const PLAYER = wallet(0xb1) as Address;
const names = ["ADMIN_PASSWORD", "POINTS_ADMINS", "CRON_SECRET"] as const;
const old = names.map((n) => process.env[n]);
const quiet = { warn: console.warn, log: console.log, info: console.info, error: console.error };
let said: string[] = [];
let { kv } = freshStores();

type Answer = { status: number; error?: string; code?: string; [key: string]: unknown };
const read = async (r: Response): Promise<Answer> => ({ ...((await r.json()) as object), status: r.status });
const act = async (action: string, more: object = {}) => read(await member.POST(send("/api/admin/points/member", { address: PLAYER, action, ...more })));
const cron = (path: string) => new Request(`https://simpcult.com${path}`, { headers: { authorization: `Bearer ${CRON}` } });
const byWallet = () => jar.set(SESSION_COOKIE, encodeSession({ address: ADMIN, method: "siwe", balance: 0 }));
const byPassword = async () => assert.equal((await login(send("/api/admin/login", { password: LONG }))).status, 200);

before(plugIn);
after(() => {
  plugOut();
  names.forEach((n, i) => (old[i] === undefined ? delete process.env[n] : (process.env[n] = old[i])));
});
beforeEach((t) => {
  // an hour into the third day of season 1
  (t as unknown as { mock: { timers: { enable(o: unknown): void } } }).mock.timers.enable({ apis: ["Date"], now: seasonBounds(1).start + 49 * 3_600_000 });
  ({ kv } = freshStores());
  jar.clear();
  globalThis.__simpRlLocal?.clear();
  chain.reset(() => ADMIN);
  Object.assign(process.env, { ADMIN_PASSWORD: LONG, POINTS_ADMINS: ADMIN, CRON_SECRET: CRON });
  said = [];
  console.warn = console.log = console.info = console.error = (...a: unknown[]) => void said.push(a.join(" "));
});
afterEach((t) => {
  Object.assign(console, quiet);
  (t as unknown as { mock: { timers: { reset(): void } } }).mock.timers.reset();
});

describe("who may do what", () => {
  it("nobody gets in without signing in", async () => {
    assert.equal((await act("forfeit", { note: "a test" })).status, 401);
    assert.equal((await queue.GET()).status, 401);
    assert.equal((await stats.GET()).status, 401);
  });

  it("the password reads, and an admin wallet gives and takes", async () => {
    await byPassword();
    assert.equal((await queue.GET()).status, 200);
    assert.equal((await member.GET(send(`/api/admin/points/member?address=${PLAYER}`))).status, 200);
    const gift = { address: PLAYER, amount: 5, bucket: "active", note: "a test", refId: "test-grant-1" };
    for (const action of ["forfeit", "restore", "clear_strike", "undo_clear_strike"]) assert.equal((await act(action, { note: "a test" })).code, "wallet_admin_required", action);
    assert.equal((await grant.POST(send("/api/admin/points/grant", gift))).status, 403);
    byWallet();
    assert.equal((await grant.POST(send("/api/admin/points/grant", gift))).status, 200);
    assert.equal((await act("forfeit", { note: "a test" })).status, 200);
    assert.equal((await act("restore")).status, 200);
  });

  it("the password does it all where no admin wallet is listed", async () => {
    process.env.POINTS_ADMINS = "";
    await byPassword();
    assert.equal((await act("forfeit", { note: "a test" })).status, 200);
  });
});

describe("the struck list", () => {
  it("is shown with the wallet, and an admin can take the wallet off it and back", async () => {
    byWallet();
    const season = seasonAt();
    await store().saddEach(K.holdOut(season), [PLAYER]);
    const strikes = (r: Answer) => (r.strikes as { season: number; struck: boolean }[]).map((s) => [s.season, s.struck]);
    assert.deepEqual(strikes(await read(await member.GET(send(`/api/admin/points/member?address=${PLAYER}`)))), [[season, true]]);
    assert.deepEqual(strikes(await act("clear_strike")), [[season, false]]);
    assert.equal((await act("clear_strike")).code, "not_struck");
    assert.deepEqual(strikes(await act("undo_clear_strike", { season })), [[season, true]]);
    assert.equal((await act("clear_strike", { season: season + 1 })).status, 400);
    assert.equal(said.filter((l) => l.includes("strike list") && l.includes(ADMIN)).length, 2);
  });
});

describe("the wallet's telegram and its 2× day", () => {
  it("a change that is being saved is not taken for a missing handle", async () => {
    byWallet();
    assert.equal((await declareHandle(PLAYER, "simp_test")).ok, true);
    // the wallet's own change is still running
    kv.setnx = async () => false;
    const r = await act("remove_tg", { note: "a test" });
    assert.deepEqual([r.status, r.code, r.error], [409, "busy", "another change to that wallet's telegram is being saved. try again in a moment."]);
  });

  it("says who took a 2× day back", async () => {
    byWallet();
    assert.equal((await act("double_day", { note: "a test" })).status, 200);
    assert.equal((await act("undo_double_day")).status, 200);
    assert.ok(said.some((l) => l.includes("taken back") && l.includes(PLAYER) && l.includes(ADMIN)));
  });
});

describe("the nightly count", () => {
  const night = () => holding.GET(cron("/api/admin/points/holding"));

  it("that couldn't read every owner says so in one line, and the next chance counts", async () => {
    chain.silent.add(9);
    const r = await read(await night());
    assert.deepEqual([r.status, r.code], [503, "count_failed"]);
    assert.equal(said.filter((l) => l.includes("nightly count")).length, 1);
    assert.equal(await lastHoldingRun(), null);

    chain.silent.clear();
    assert.equal((await read(await recheck.GET(cron("/api/cron/recheck")))).counted, true);
    assert.equal((await lastHoldingRun())?.tokensCounted, 421);
    // once is enough
    assert.equal((await read(await recheck.GET(cron("/api/cron/recheck")))).counted, false);
  });

  it("can be started by an admin, whose name is kept", async () => {
    byWallet();
    chain.down = true;
    assert.equal((await holding.POST(send("/api/admin/points/holding", {}))).status, 503);
    chain.down = false;
    assert.equal((await read(await holding.POST(send("/api/admin/points/holding", {})))).tokensCounted, 421);
    assert.ok(said.some((l) => l.includes("holding count by") && l.includes(ADMIN)));
  });

  it("the figures say how many NFTs a whole snapshot has", async () => {
    byWallet();
    assert.equal((await read(await stats.GET())).nftSupply, 421);
  });
});
