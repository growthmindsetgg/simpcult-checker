import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Payment } from "../ads";
import { BOARD_DAYS, DRAFTS_MAX, SPOTS, TEXT_MAX, checkLink, checkText, hostOf, isPunycode, isShowing, phaseAt, withScheme, type Ad } from "../rules";

const { MemoryKV } = await import("@/lib/server/store");
const { approve, listForReview, liveAds, markPaid, markReturned, myAds, refuse, removeDraft, saveDraft, waitFor, whyNotForSale } = await import("../ads");

const A = `0x${"Aa".repeat(20)}`;
const B = `0x${"b".repeat(40)}`;
const NOW = Date.parse("2026-12-24T12:00:00Z");
const DAY = 86_400_000;
const LINE = { text: "Fresh hats for simps", link: "https://hats.xyz/shop" };
const tx = (n: number) => `0x${n.toString(16).padStart(64, "f")}`;
const realNow = Date.now;

let clock = NOW;
beforeEach(() => {
  clock = NOW;
  Date.now = () => clock;
  globalThis.__simpKV = new MemoryKV(() => clock);
  globalThis.__simpLiveAds = undefined;
});
test.after(() => (Date.now = realNow));

const refusedWith = (re: RegExp, status?: number) => (e: unknown) => {
  assert.match((e as Error).message, re);
  if (status) assert.equal((e as { status: number }).status, status);
  return true;
};
const MON = 10n ** 18n;
const pay = (wallet: string, tx: string, paidAt: number, over: Partial<Payment> = {}): Payment => ({ wallet, tx, log: 0, wei: 10_000n * MON, price: 10_000n * MON, paidAt, ...over });
/** a draft that has been paid for */
async function paidAd(n = 1, wallet = A) {
  const ad = await saveDraft(wallet, LINE);
  await markPaid(ad.id, pay(wallet, tx(n), clock));
  return ad.id;
}

test("the line: one line, 60 visible characters", () => {
  assert.deepEqual(checkText("  Two   hats  "), { ok: true, value: "Two hats" });
  assert.ok(checkText("x".repeat(TEXT_MAX)).ok);
  assert.ok(checkText("🎩".repeat(TEXT_MAX - 3) + "hat").ok, "an emoji counts as one");
  assert.ok(checkText("Simp für alle: 10% ♥").ok);
  for (const bad of ["", "   ", null, 7, {}, "ab", "!!!!!", "x".repeat(TEXT_MAX + 1), "two\nlines", "a\u0000bc", "abc\u202Edef", "ab\u200Bcd", "tab\tbed", "e\u0301\u0301\u0301\u0301vil", "<b>hats</b>", "<script src=x>"]) {
    assert.equal(checkText(bad).ok, false, JSON.stringify(bad));
  }
  assert.ok(checkText("I <3 hats").ok);
});

test("the link: a public https address and nothing else", () => {
  assert.deepEqual(checkLink(" https://Hats.xyz/shop?x=1 "), { ok: true, value: "https://hats.xyz/shop?x=1" });
  for (const bad of [
    "", null, "hats.xyz", "http://hats.xyz", "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>", "https:/hats.xyz", "https:hats.xyz", "https:///hats.xyz", "//hats.xyz",
    "https://user@hats.xyz", "https://hats.xyz:8443/", "https://localhost/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://hats/", "https://box.local/", "https://ha ts.xyz", "https://hats.xyz/\u202Egpj", "https://hats.xyz\\@evil.com", `https://hats.xyz/${"a".repeat(300)}`, "java\nscript:alert(1)", "blob:https://hats.xyz/1",
  ]) assert.equal(checkLink(bad).ok, false, String(bad));
});

test("a name typed without https:// is completed, anything else is left for the check to refuse", () => {
  assert.equal(withScheme(" example.com/a?b=1 "), "https://example.com/a?b=1");
  for (const typed of ["https://example.com", "http://example.com", "javascript:alert(1)", "mailto:a@b.co", "//example.com", "example", "two words.com", ""]) assert.equal(withScheme(typed), typed);
});

test("a look-alike name is shown the way the browser opens it", () => {
  const c = checkLink("https://m\u043Enad.xyz/claim");
  assert.ok(c.ok);
  assert.match(hostOf(c.value), /^xn--/);
  assert.ok(isPunycode(c.value) && !isPunycode("https://www.monad.xyz/"));
  assert.equal(hostOf("https://www.monad.xyz/x"), "monad.xyz");
  assert.equal(hostOf("nope"), "");
});

test("drafts: saved, changed, removed, and limited per wallet", async () => {
  const ad = await saveDraft(A, LINE);
  const changed = await saveDraft(A.toLowerCase(), { id: ad.id, text: "Even better hats", link: LINE.link });
  assert.equal(changed.id, ad.id);
  assert.deepEqual((await myAds(A)).ads.map((a) => a.text), ["Even better hats"]);
  await assert.rejects(saveDraft(B, { ...LINE, id: ad.id }), refusedWith(/gone/, 404), "nobody edits another wallet's draft");
  await assert.rejects(saveDraft(A, { ...LINE, id: "__proto__" }), refusedWith(/gone/, 404));
  for (let i = 1; i < DRAFTS_MAX; i++) await saveDraft(A, LINE);
  await assert.rejects(saveDraft(A, LINE), refusedWith(/3 drafts/, 409));
  await removeDraft(B, ad.id);
  assert.equal((await myAds(A)).ads.length, DRAFTS_MAX, "nor removes one");
  await removeDraft(A, ad.id);
  assert.equal((await myAds(A)).ads.length, DRAFTS_MAX - 1);
  assert.deepEqual((await myAds(B)).ads, []);
  await assert.rejects(saveDraft(A, { text: "ok then", link: "http://x.xyz" }), refusedWith(/https/, 400));
});

test("from draft to paid to live to over: seven days from the approval, to the millisecond", async () => {
  const id = await paidAd();
  let mine = (await myAds(A)).ads;
  assert.deepEqual(mine.map((a) => [a.id, a.state]), [[id, "paid"]], "the draft became the paid advert");
  assert.deepEqual(await liveAds(), [], "nothing shows before an admin read it");
  await assert.rejects(saveDraft(A, { ...LINE, id }), refusedWith(/already paid/, 404), "no edits after paying");

  clock = NOW + 2 * DAY;
  const live = await approve(id);
  assert.equal(live.startsAt, NOW + 2 * DAY, "waiting for review costs no days");
  assert.equal(live.endsAt! - live.startsAt!, BOARD_DAYS * DAY);
  assert.deepEqual(await liveAds(), [{ id, ...LINE, startsAt: live.startsAt, endsAt: live.endsAt }], "and nothing about who paid");

  clock = live.endsAt! - 1;
  assert.equal((await liveAds()).length, 1);
  clock = live.endsAt!;
  assert.equal((await liveAds()).length, 0);
  mine = (await myAds(A)).ads;
  assert.equal(phaseAt(mine[0], clock), "over");
  assert.ok(isShowing({ startsAt: 5, endsAt: 6 }, 5) && !isShowing({ startsAt: 5, endsAt: 6 }, 6) && !isShowing({ startsAt: 5, endsAt: 6 }, 4));
});

test("the shop may say the same payment twice, even at once", async () => {
  const ad = await saveDraft(A, LINE);
  const p = pay(A, tx(1), NOW);
  await Promise.all([markPaid(ad.id, p), markPaid(ad.id, p), markPaid(ad.id, { ...p, tx: p.tx.toUpperCase().replace("0X", "0x") })]);
  await approve(ad.id);
  await markPaid(ad.id, p);
  const r = await listForReview();
  assert.deepEqual([r.waiting.length, r.live.length], [0, 1], "one advert, still live");
  assert.equal((await myAds(A)).ads.length, 1);
});

test("a payment already written down is never written down again, also once its order is forgotten", async () => {
  const id = await paidAd(1);
  await refuse(id, "Not this one");
  await markReturned(id);
  // 90 days on nobody knows which advert it was for, so the shop asks with none
  assert.equal(await markPaid("", pay(A, tx(1), NOW)), "paid");
  assert.equal((await listForReview()).waiting.length, 0);
  assert.equal(await markPaid(id, pay(B, tx(2), NOW)), "twice");
  assert.equal(await markPaid("", pay(B, tx(2), NOW)), "twice", "and the answer stays the same");
  assert.equal(await markPaid("", pay(B, tx(2), NOW, { log: 1 })), "lost", "another payment in the same transaction is its own");
  assert.equal((await listForReview()).waiting.length, 2);
});

test("money never disappears: a second payment and one without a draft wait for the admin, who can only send them back", async () => {
  const id = await paidAd(1);
  await markPaid(id, pay(B, tx(2), NOW + 1));
  await markPaid(id, pay(B, tx(2), NOW + 1));
  await markPaid("abcdefghijkl", pay(B, tx(3), NOW + 2));
  await markPaid("../../etc", pay(B, tx(4), NOW + 3));
  const { waiting } = await listForReview();
  assert.deepEqual(waiting.map((a) => a.orphan), [undefined, "twice", "lost", "lost"]);
  assert.ok(waiting.slice(1).every((a) => a.paid!.wallet === B));
  await assert.rejects(approve(waiting[1].id), refusedWith(/twice/, 409));
  await assert.rejects(approve(waiting[2].id), refusedWith(/gone/, 409));
  assert.equal((await refuse(waiting[1].id, "Paid twice")).state, "refused");
  assert.equal((await approve(id)).state, "live", "the first payment still counts");
});

test("too little buys nothing: a real try is written down to the last digit, dust isn't", async () => {
  const ad = await saveDraft(A, LINE);
  const wei = 9_999n * MON + 7n;
  for (const again of [1, 2]) assert.equal(await markPaid(ad.id, pay(A, tx(1), NOW, { wei })), "short", `time ${again}`);
  assert.equal(await markPaid(ad.id, pay(A, tx(2), NOW, { wei: 100n * MON - 1n })), "small");
  const { waiting } = await listForReview();
  assert.deepEqual(waiting.map((a) => [a.orphan, a.paid!.wei]), [["short", String(wei)]]);
  await assert.rejects(approve(waiting[0].id), refusedWith(/less than the price/, 409));
  assert.equal(await markPaid(ad.id, pay(A, tx(3), NOW)), "paid", "the draft can still be paid for");
});

test("two payments in one transaction are two payments", async () => {
  const ad = await saveDraft(A, LINE);
  const both = async () => [await markPaid(ad.id, pay(A, tx(1), NOW)), await markPaid(ad.id, pay(A, tx(1), NOW, { log: 1, wei: 20_000n * MON }))];
  for (const again of [1, 2]) assert.deepEqual(await both(), ["paid", "twice"], `time ${again}`);
  const { waiting } = await listForReview();
  assert.deepEqual(waiting.map((a) => a.paid!.wei).sort(), [String(10_000n * MON), String(20_000n * MON)]);
  assert.equal((await refuse(waiting.find((a) => a.orphan)!.id, "Paid twice")).state, "refused", "its long id is one the admin's page can name");
});

test("a line that shows nothing is refused, an emoji isn't", () => {
  for (const text of ["\u3164\u3164\u3164\u3164", "Hats\u2800\u2800 here", "Hats\u115f for simps", "Hats\u{e0101} for simps"]) {
    const got = checkText(text);
    assert.ok(!got.ok && /invisible/.test(got.error), JSON.stringify(text));
  }
  assert.ok(checkText("Hats \u2665\ufe0f for simps").ok);
});

test("money that is owed never falls off the admin's list", async () => {
  for (let i = 0; i < 70; i++) {
    await markPaid("abcdefghijkl", pay(B, `0x${String(i).padStart(64, "0")}`, NOW + i));
  }
  for (const a of (await listForReview()).waiting) await refuse(a.id, "No advert");
  assert.equal((await listForReview()).done.length, 70);
});

test("a payer who isn't the writer is kept for the refund", async () => {
  const ad = await saveDraft(A, LINE);
  await markPaid(ad.id, pay(B, tx(1), NOW));
  const [w] = (await listForReview()).waiting;
  assert.deepEqual([w.wallet, w.paid!.wallet], [A.toLowerCase(), B]);
});

test("refusing: needs a reason, can't be undone, and the refund is noted once it went out", async () => {
  const id = await paidAd();
  await assert.rejects(refuse(id, " \n "), refusedWith(/reason/));
  const no = await refuse(id, "Promises profit\u0000 ".repeat(40));
  assert.ok(no.state === "refused" && [...no.reason!].length <= 200 && !/\p{C}/u.test(no.reason!));
  await assert.rejects(approve(id), refusedWith(/already refused/, 409));
  await assert.rejects(refuse(id, "again"), refusedWith(/already refused/, 409));
  await markReturned(id);
  clock += 5_000;
  assert.equal((await markReturned(id)).returnedAt, NOW, "the first note stands");
  const id2 = await paidAd(2);
  await assert.rejects(markReturned(id2), refusedWith(/Only a refused/, 409));
  await assert.rejects(refuse("nosuchadvert", "x"), refusedWith(/isn't here/, 404));
  await assert.rejects(approve("__proto__"), refusedWith(/missing id/, 400));
});

test("a running advert can be taken down at once", async () => {
  const id = await paidAd();
  await approve(id);
  assert.equal((await liveAds()).length, 1);
  clock += DAY;
  const ad = await refuse(id, "The site changed to something else");
  assert.equal(ad.endsAt, clock);
  assert.deepEqual(await liveAds(), []);
});

test("the admins see who approved, refused and sent back; the advert's owner and the public don't", async () => {
  const id = await paidAd();
  await approve(id, "0xadmin1");
  await approve(id, "0xadmin2");
  assert.equal((await listForReview()).live[0].approvedBy, "0xadmin1", "whoever put it up, not whoever pressed again");
  assert.doesNotMatch(JSON.stringify([await liveAds(), await globalThis.__simpKV!.get("billboard:live"), await myAds(A)]), /0xadmin/);
  await refuse(id, "The site changed", "password");
  await markReturned(id, "0xadmin3");
  await markReturned(id, "0xadmin4");
  const [ad] = (await listForReview()).done;
  assert.deepEqual([ad.approvedBy, ad.refusedBy, ad.returnedBy], ["0xadmin1", "password", "0xadmin3"]);
  const mine = await myAds(A);
  assert.equal(mine.ads[0].reason, "The site changed");
  assert.ok(!Object.keys(mine.ads[0]).some((k) => k.endsWith("By")));
});

test("approving twice keeps the first dates", async () => {
  const id = await paidAd();
  const first = await approve(id);
  clock += DAY;
  assert.equal((await approve(id)).endsAt, first.endsAt);
});

test("spots: a full board takes no more money, and the admin hears when the next one opens", async () => {
  const ids: string[] = [];
  for (let i = 0; i < SPOTS; i++) {
    const ad = await saveDraft(`0x${String(i).repeat(40)}`, LINE);
    assert.equal(await whyNotForSale(ad.id), null);
    await markPaid(ad.id, pay(A, tx(i), NOW + i));
    ids.push(ad.id);
  }
  const late = await saveDraft(B, LINE);
  assert.match((await whyNotForSale(late.id))!, /full/);
  assert.match((await whyNotForSale(ids[0]))!, /already paid/);
  assert.match((await whyNotForSale("abcdefghijkl"))!, /Save/);
  for (const id of ids) await approve(id);
  const { spots } = await myAds(B);
  assert.deepEqual(spots, { total: SPOTS, free: 0, nextAt: NOW + 7 * DAY });
  await markPaid(late.id, pay(B, tx(99), NOW));
  await assert.rejects(approve(late.id), refusedWith(/spots are taken.*2026-12-31 12:00 UTC/, 409));
  clock = NOW + 7 * DAY;
  assert.equal((await approve(late.id)).state, "live");
});

test("the last spot paid for twice: the later one hears that it waits, and until when", async () => {
  const drafts = await Promise.all(Array.from({ length: SPOTS + 2 }, (_, i) => saveDraft(`0x${String(i).repeat(40)}`, LINE)));
  const mine = async (i: number) => (await myAds(`0x${String(i).repeat(40)}`)).waits;
  // the board has one spot left, and three buyers were given a price for it
  for (let i = 0; i < SPOTS - 1; i++) {
    clock = NOW + i;
    await markPaid(drafts[i].id, pay(A, tx(i), NOW + i));
    await approve(drafts[i].id);
  }
  clock = NOW + 1000;
  assert.equal(await waitFor(drafts[SPOTS].id), null, "not paid for yet");
  const last = [SPOTS - 1, SPOTS, SPOTS + 1];
  for (const i of [last[0], last[2], last[1]]) await markPaid(drafts[i].id, pay(A, tx(i), NOW + 100 + i));
  assert.equal(await waitFor(drafts[last[0]].id), null, "the first of them has the spot");
  assert.deepEqual(await waitFor(drafts[last[1]].id), { from: NOW + 7 * DAY });
  assert.deepEqual(await waitFor(drafts[last[2]].id), { from: NOW + 1 + 7 * DAY }, "in the order they were paid, not written down");
  assert.deepEqual(await mine(last[0]), {});
  assert.deepEqual(await mine(last[1]), { [drafts[last[1]].id]: { from: NOW + 7 * DAY } });
  await refuse(drafts[0].id, "No.");
  assert.equal(await waitFor(drafts[last[1]].id), null, "a spot that opens early ends the wait");
  assert.equal(await waitFor("abcdefghijkl"), null);
});

test("a board full of adverts nobody has read yet: it waits, with no day to name", async () => {
  const drafts = await Promise.all(Array.from({ length: SPOTS + 1 }, () => saveDraft(`0x${randomBytes(20).toString("hex")}`, LINE)));
  for (const [i, d] of drafts.entries()) await markPaid(d.id, pay(A, tx(i), NOW + i));
  assert.deepEqual(await waitFor(drafts[SPOTS].id), {});
  assert.equal(await waitFor(drafts[SPOTS - 1].id), null);
});

test("two admins at once: one change is saved, the other is asked to try again", async () => {
  const id = await paidAd();
  const r = await Promise.allSettled([approve(id), refuse(id, "No")]);
  assert.deepEqual(r.map((x) => x.status), ["fulfilled", "rejected"]);
  assert.equal((await listForReview()).live.length, 1);
});

test("the board: one read per ten minutes, and the last known adverts when the database is down", async () => {
  await approve(await paidAd());
  globalThis.__simpLiveAds = undefined;
  let reads = 0;
  const real = globalThis.__simpKV!;
  const get = real.get.bind(real);
  real.get = (async (k: string) => (reads++, get(k))) as typeof real.get;
  for (let i = 0; i < 20; i++) await liveAds();
  assert.equal(reads, 1);
  real.get = async () => { reads++; throw new Error("limit"); };
  const warn = console.warn;
  console.warn = () => {};
  clock += 11 * 60_000;
  assert.equal((await liveAds()).length, 1);
  await liveAds();
  assert.equal(reads, 2, "a failing database isn't asked again at once");
  console.warn = warn;
});

test("old rows: a draft expires, and a paid advert under older rules is checked again before it goes up", async () => {
  await saveDraft(A, LINE);
  clock += 61 * DAY;
  assert.deepEqual((await myAds(A)).ads, []);
  const bad: Ad = { id: "oldadvert0001", wallet: B, text: "Old", link: "http://old.xyz", state: "paid", createdAt: 1, updatedAt: 1, paid: { wallet: B, tx: tx(1), log: 0, wei: "1", at: 1 } };
  await globalThis.__simpKV!.hset("billboard:ads", bad.id, bad);
  await assert.rejects(approve(bad.id), refusedWith(/https/, 409));
});
