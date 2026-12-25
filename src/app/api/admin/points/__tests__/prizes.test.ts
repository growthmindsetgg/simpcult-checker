/** Admin → Prizes and closing a season: the password may look, paying takes an admin wallet. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";
import { jar, send } from "@/lib/server/__tests__/browser";
import type { Address } from "viem";

const { POST: login } = await import("../../login/route");
const { GET: lists, POST: pay } = await import("../gameweek/route");
const { POST: close } = await import("../settle/route");
const { encodeSession, SESSION_COOKIE } = await import("@/lib/server/session");
const { K } = await import("@/lib/points/keys");
const { store } = await import("@/lib/points/store");
const { gameWeekId } = await import("@/lib/points/ledger");
const { previousWeek, weekReadyMs } = await import("@/lib/points/gameweek");

const ADMIN = wallet(0xad) as Address;
const before = { ADMIN_PASSWORD: process.env.ADMIN_PASSWORD, POINTS_ADMINS: process.env.POINTS_ADMINS };

beforeEach(() => {
  freshStores();
  jar.clear();
  process.env.ADMIN_PASSWORD = "a long enough test password";
  process.env.POINTS_ADMINS = ADMIN;
});
afterEach(() => {
  jar.clear();
  for (const [k, v] of Object.entries(before)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

const said = async (r: Response) => ({ status: r.status, code: ((await r.json()) as { code?: string }).code });

test("weekly prizes and closing a season: the password sees the lists, only an admin wallet pays or closes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T12:00:00Z") });
  const week = previousWeek(gameWeekId());
  const plan = { week, at: weekReadyMs(week), winners: [], paid: [], failed: [], done: false, candidates: [], skipped: [], end: true };
  await store().set(K.gameWeekClose(week), plan);
  const approve = () => pay(send("/api/admin/points/gameweek", { week, action: "approve", winners: [] }));
  const settle = () => close(send("/api/admin/points/settle", { season: 1 }));

  assert.equal((await said(await approve())).status, 401);
  await login(send("/api/admin/login", { password: process.env.ADMIN_PASSWORD }));
  assert.equal((await lists()).status, 200);
  assert.deepEqual(await said(await approve()), { status: 403, code: "wallet_admin_required" });
  assert.deepEqual(await said(await settle()), { status: 403, code: "wallet_admin_required" });

  // an admin wallet signed in yesterday is told to sign in again, not to find an admin wallet
  jar.set(SESSION_COOKIE, encodeSession({ address: ADMIN, method: "siwe", balance: 0 }));
  t.mock.timers.tick(13 * 3_600_000);
  await login(send("/api/admin/login", { password: process.env.ADMIN_PASSWORD }));
  assert.match(((await (await approve()).json()) as { error: string }).error, /more than 12 hours old/);

  jar.set(SESSION_COOKIE, encodeSession({ address: ADMIN, method: "siwe", balance: 0 }));
  assert.notEqual((await approve()).status, 403);
  assert.notEqual((await settle()).status, 403);
});

test("a running season can't be closed early on the live site", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-30T12:00:00Z") });
  const env = process.env as Record<string, string | undefined>;
  const { NODE_ENV: mode, SESSION_SECRET: secret } = env;
  env.NODE_ENV = "production";
  env.SESSION_SECRET = "a session secret for this test, long enough";
  jar.set(SESSION_COOKIE, encodeSession({ address: ADMIN, method: "siwe", balance: 0 }));
  try {
    const r = await close(send("/api/admin/points/settle", { season: 1, force: true, evenWithOpenPrizes: true }));
    assert.deepEqual(await said(r), { status: 409, code: "season_live" });
  } finally {
    env.NODE_ENV = mode;
    if (secret === undefined) delete env.SESSION_SECRET;
    else env.SESSION_SECRET = secret;
  }
});
