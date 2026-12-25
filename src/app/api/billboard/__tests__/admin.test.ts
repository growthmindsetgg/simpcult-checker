import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Address } from "viem";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";
import { jar, send } from "@/lib/server/__tests__/browser";

/** The review page's routes: who may decide, and that it is written down who did. */
const { GET, POST } = await import("../admin/route");
const ads = await import("@/lib/billboard/ads");
const { encodeSession, SESSION_COOKIE } = await import("@/lib/server/session");

const ADMIN = wallet(0xad) as Address;
const buyer = wallet(0xb0b);
const MON = 10n ** 18n;
const signIn = (address: Address) => jar.set(SESSION_COOKIE, encodeSession({ address, method: "siwe", balance: 0 }));

async function paidAdvert() {
  const ad = await ads.saveDraft(buyer, { text: "Come and play the slots with us", link: "https://example.com" });
  await ads.markPaid(ad.id, { wallet: buyer, tx: `0x${"1".repeat(64)}`, log: 0, wei: 10_000n * MON, price: 10_000n * MON, paidAt: Date.now() });
  return ad.id;
}

const before = process.env.POINTS_ADMINS;
beforeEach(() => {
  freshStores();
  jar.clear();
  process.env.POINTS_ADMINS = ADMIN;
});
afterEach(() => {
  if (before === undefined) delete process.env.POINTS_ADMINS;
  else process.env.POINTS_ADMINS = before;
});

test("an admin's name stands on what they decided: for admins, not for the advert's owner or the board", async () => {
  const id = await paidAdvert();
  signIn(ADMIN);
  for (const [action, field] of [["approve", "approvedBy"], ["refuse", "refusedBy"], ["returned", "returnedBy"]] as const) {
    const r = await POST(send("/api/billboard/admin", { id, action, reason: "not for us" }));
    assert.equal(r.status, 200, action);
    assert.equal(((await r.json()) as { ad: Record<string, unknown> }).ad[field], ADMIN, action);
  }
  assert.match(JSON.stringify(await (await GET()).json()), new RegExp(ADMIN));
  assert.doesNotMatch(JSON.stringify(await ads.myAds(buyer)), new RegExp(ADMIN));
});

test("nobody else sees the list or changes it", async () => {
  const id = await paidAdvert();
  assert.equal((await GET()).status, 401);
  signIn(buyer as Address);
  assert.equal((await GET()).status, 403);
  assert.equal((await POST(send("/api/billboard/admin", { id, action: "approve" }))).status, 403);
  assert.equal((await ads.listForReview()).waiting.length, 1);
});
