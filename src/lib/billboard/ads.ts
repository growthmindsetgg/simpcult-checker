import "server-only";
import { randomBytes } from "node:crypto";
import { kv } from "@/lib/server/store";
import { HttpError } from "@/lib/points/http";
import { DRAFTS_MAX, SPOTS, approved, asLive, checkLink, checkText, isAdId, isShowing, pay, phaseAt, refused, returned, waitOf, withoutAdmins, type Ad, type Checked, type LiveAd, type Wait } from "./rules";

/**
 * Where adverts are kept.
 *
 *   billboard:mine:<wallet>  hash, id → draft          one wallet's unpaid drafts, gone after 60 days
 *   billboard:owner:<id>     the wallet of a draft     the shop only knows the advert's id
 *   billboard:ads            hash, id → advert         every advert that was paid for
 *   billboard:live           list of adverts running   the only key the public side reads
 *
 * The database has a daily command limit, so the board and the news read one key, at most once per
 * ten minutes per server; the page and the admin read one or two hashes per visit.
 */
const K = {
  mine: (wallet: string) => `billboard:mine:${wallet.toLowerCase()}`,
  owner: (id: string) => `billboard:owner:${id}`,
  ads: "billboard:ads",
  live: "billboard:live",
  lock: "billboard:lock",
};
const DRAFT_TTL = 60 * 86_400;
const LIVE_CACHE_MS = 10 * 60_000;

declare global {
  var __simpLiveAds: { at: number; ads: LiveAd[] } | undefined;
}

const must = <T>(c: Checked<T>, status = 400): T => {
  if (!c.ok) throw new HttpError(status, c.error);
  return c.value;
};

/** time first, so ids sort by age; the rest can't be guessed */
const newId = (now: number) => `${now.toString(36)}${BigInt(`0x${randomBytes(6).toString("hex")}`).toString(36).padStart(10, "0")}`;

const byAge = (a: Ad, b: Ad) => b.createdAt - a.createdAt;

export type Spots = { total: number; free: number; /** when the next one opens, if none is free */ nextAt?: number };

/** Paid adverts still waiting count too: selling the same spot twice would leave one of them waiting for days. */
function spotsOf(all: Ad[], now: number): Spots {
  const live = all.filter((a) => phaseAt(a, now) === "live");
  const taken = live.length + all.filter((a) => a.state === "paid" && !a.orphan).length;
  const nextAt = live.length ? Math.min(...live.map((a) => a.endsAt!)) : undefined;
  return { total: SPOTS, free: Math.max(0, SPOTS - taken), ...(taken >= SPOTS && nextAt ? { nextAt } : {}) };
}

/* ─────────────────────────────── the buyer ─────────────────────────────── */

export type Mine = { ads: Ad[]; spots: Spots; /** by id: the paid ones the board has no room for yet */ waits: Record<string, Wait> };

export async function myAds(wallet: string, now = Date.now()): Promise<Mine> {
  const [drafts, paid] = await Promise.all([kv().hgetall<Ad>(K.mine(wallet)), kv().hgetall<Ad>(K.ads)]);
  const all = Object.values(paid ?? {});
  const own = all.filter((a) => a.wallet === wallet.toLowerCase()).map(withoutAdmins);
  // paid but not yet cleared out of the drafts (the server stopped in between): the paid one counts
  const waiting = Object.values(drafts ?? {}).filter((d) => !paid?.[d.id]);
  const waits = own.flatMap((a) => {
    const wait = waitOf(a, all, now);
    return wait ? [[a.id, wait] as const] : [];
  });
  return { ads: [...own, ...waiting].sort(byAge), spots: spotsOf(all, now), waits: Object.fromEntries(waits) };
}

/** a new draft, or with `id` a change to one */
export async function saveDraft(wallet: string, input: { id?: unknown; text?: unknown; link?: unknown }, now = Date.now()): Promise<Ad> {
  const text = must(checkText(input.text));
  const link = must(checkLink(input.link));
  const me = wallet.toLowerCase();
  const drafts = (await kv().hgetall<Ad>(K.mine(me))) ?? {};
  let ad: Ad;
  if (input.id !== undefined && input.id !== null) {
    const old = isAdId(input.id) && Object.hasOwn(drafts, input.id) ? drafts[input.id] : null;
    if (!old) throw new HttpError(404, "That draft is gone, or it is already paid for.", "no_draft");
    ad = { ...old, text, link, updatedAt: now };
  } else {
    if (Object.keys(drafts).length >= DRAFTS_MAX) throw new HttpError(409, `You can keep ${DRAFTS_MAX} drafts. Change or remove one.`, "too_many");
    ad = { id: newId(now), wallet: me, text, link, state: "draft", createdAt: now, updatedAt: now };
  }
  // the pointer first: a draft the shop can't find must never be offered for sale
  await kv().set(K.owner(ad.id), me, DRAFT_TTL);
  await kv().hset(K.mine(me), ad.id, ad);
  await kv().expire(K.mine(me), DRAFT_TTL);
  return ad;
}

export async function removeDraft(wallet: string, id: unknown): Promise<void> {
  if (!isAdId(id)) throw new HttpError(400, "missing id");
  // the pointer stays until it runs out: a payment already on its way still finds whose it was
  await kv().hdel(K.mine(wallet), id);
}

/* ─────────────────────────────── the shop ─────────────────────────────── */

/** For the shop, before it quotes: is this a draft that can be paid for now? Null when it is, else why not. */
export async function whyNotForSale(adId: string, now = Date.now()): Promise<string | null> {
  if (!isAdId(adId)) return "Save the advert first.";
  const [owner, all] = await Promise.all([kv().get<string>(K.owner(adId)), kv().hgetall<Ad>(K.ads)]);
  if (all?.[adId]) return "This advert is already paid for.";
  if (!owner || !(await kv().hget<Ad>(K.mine(owner), adId))) return "Save the advert first.";
  return spotsOf(Object.values(all ?? {}), now).free > 0 ? null : "The board is full for now.";
}

/** one payment on the chain: `log` is its place in the transaction, `price` what the buyer was asked for */
export type Payment = { wallet: string; tx: string; log: number; wei: bigint; price: bigint; paidAt: number };
/** what became of a payment: the advert has it, or why it goes back; "small" is not written down at all */
export type PaidFor = "paid" | NonNullable<Ad["orphan"]> | "small";

/** under a hundredth of the price is no try at paying it: the admin's list would only fill up with dust */
const DUST = 100n;

/**
 * The shop calls this once it has seen the payment on the chain. Safe to call again with the same
 * payment: the answer stays the same. The money has moved by then, so whatever is wrong, the payment
 * is written down for the admin rather than refused: too little, a second payment for one advert, or
 * one whose draft is gone, gets a line of its own that can only be refused and sent back.
 */
export async function markPaid(adId: string, p: Payment): Promise<PaidFor> {
  const paid = { wallet: p.wallet.toLowerCase(), tx: p.tx.toLowerCase(), log: p.log, wei: String(p.wei), at: p.paidAt };
  // named after the transaction and the place in it, so two stray payments can never share a line
  const stray = async (orphan: NonNullable<Ad["orphan"]>, like?: Ad): Promise<PaidFor> => {
    // the order that said which advert this paid for runs out one day: a payment already written down stays where it is
    const known = Object.values((await kv().hgetall<Ad>(K.ads)) ?? {}).find((a) => a.paid?.tx === paid.tx && a.paid.log === paid.log);
    if (known) return known.orphan ?? "paid";
    const id = `x${paid.tx.replace(/^0x/, "")}n${paid.log}`;
    await kv().hsetnx(K.ads, id, { id, wallet: paid.wallet, text: like?.text ?? "", link: like?.link ?? "", state: "paid", createdAt: p.paidAt, updatedAt: p.paidAt, paid, orphan } satisfies Ad);
    return orphan;
  };
  if (p.wei * DUST < p.price) return "small";
  if (p.wei < p.price) return stray("short");

  const existing = isAdId(adId) ? await kv().hget<Ad>(K.ads, adId) : null;
  if (existing) {
    if (existing.paid?.tx !== paid.tx || existing.paid.log !== paid.log) return stray("twice", existing);
    // the first call may have stopped before clearing the draft
    await kv().hdel(K.mine(existing.wallet), adId);
    return "paid";
  }
  const owner = isAdId(adId) ? await kv().get<string>(K.owner(adId)) : null;
  const draft = owner ? await kv().hget<Ad>(K.mine(owner), adId) : null;
  if (!owner || !draft) return stray("lost");
  if (!(await kv().hsetnx(K.ads, adId, pay(draft, paid)))) {
    // another call got there between the read and the write: sort it out against what it wrote
    return markPaid(adId, p);
  }
  await kv().hdel(K.mine(owner), adId);
  return "paid";
}

/** For the shop, after a payment: is the board too full for this advert just now? Null when there is room. */
export async function waitFor(adId: string, now = Date.now()): Promise<Wait | null> {
  const all = (await kv().hgetall<Ad>(K.ads)) ?? {};
  return Object.hasOwn(all, adId) ? waitOf(all[adId], Object.values(all), now) : null;
}

/** the payments that are income, as "transaction:place": an advert that was let on the board, and no MON that goes back */
export async function paidAdverts(): Promise<Set<string>> {
  const all = Object.values((await kv().hgetall<Ad>(K.ads)) ?? {});
  return new Set(all.filter((a) => a.state === "live" && a.paid && !a.orphan && !a.returnedAt).map((a) => `${a.paid!.tx.toLowerCase()}:${a.paid!.log}`));
}

/* ─────────────────────────────── the admin ─────────────────────────────── */

export type Review = { waiting: Ad[]; live: Ad[]; /** every refused advert whose MON is still here, then the newest of the rest */ done: Ad[]; spots: Spots };

export async function listForReview(now = Date.now()): Promise<Review> {
  const all = Object.values((await kv().hgetall<Ad>(K.ads)) ?? {}).sort(byAge);
  const owed = (a: Ad) => a.state === "refused" && !a.returnedAt;
  const done = all.filter((a) => ["refused", "over"].includes(phaseAt(a, now)));
  return {
    // whoever paid first is read first
    waiting: all.filter((a) => a.state === "paid").sort((a, b) => a.paid!.at - b.paid!.at),
    live: all.filter((a) => phaseAt(a, now) === "live"),
    // money that is owed is never cut off the list
    done: [...done.filter(owed), ...done.filter((a) => !owed(a)).slice(0, 60)],
    spots: spotsOf(all, now),
  };
}

/** one admin change at a time: two at once could both take the last spot, or refuse what the other just approved */
async function change(id: string, fn: (ad: Ad, all: Ad[]) => Ad): Promise<Ad> {
  if (!isAdId(id)) throw new HttpError(400, "missing id");
  const token = randomBytes(8).toString("hex");
  if (!(await kv().setnx(K.lock, token, 15))) throw new HttpError(409, "Another change is being saved. Try again in a moment.");
  try {
    const all = (await kv().hgetall<Ad>(K.ads)) ?? {};
    const ad = Object.hasOwn(all, id) ? all[id] : null;
    if (!ad) throw new HttpError(404, "That advert isn't here.");
    const next = fn(ad, Object.values(all));
    if (next !== ad) await kv().hset(K.ads, id, next);
    await publish(Object.values({ ...all, [id]: next }));
    return next;
  } finally {
    await kv().delIf(K.lock, token);
  }
}

/** the public list, written again from the full record at every change, so a missed write heals at the next one */
async function publish(all: Ad[]): Promise<void> {
  const now = Date.now();
  const ads = all.filter((a) => phaseAt(a, now) === "live").sort((a, b) => a.startsAt! - b.startsAt!).map(asLive);
  if (ads.length) await kv().set(K.live, ads, Math.ceil((Math.max(...ads.map((a) => a.endsAt)) - now) / 1000));
  else await kv().del(K.live);
  globalThis.__simpLiveAds = { at: now, ads };
}

/**
 * On the board for seven days from now. Approving one that already runs changes nothing but writes the
 * public list again. `by`, here and below: the admin who did it, kept with the advert.
 */
export function approve(id: string, by?: string, now = Date.now()): Promise<Ad> {
  return change(id, (ad, all) => {
    if (phaseAt(ad, now) === "live") return ad;
    const next = must(approved(ad, now), 409);
    const live = all.filter((a) => phaseAt(a, now) === "live");
    if (live.length >= SPOTS) throw new HttpError(409, `All ${SPOTS} spots are taken. The next one opens on ${new Date(Math.min(...live.map((a) => a.endsAt!))).toISOString().slice(0, 16).replace("T", " ")} UTC.`);
    return { ...next, approvedBy: by };
  });
}

/** Refuses a waiting advert, or takes a running one down. The MON goes back by hand. */
export const refuse = (id: string, reason: string, by?: string, now = Date.now()): Promise<Ad> => change(id, (ad) => ({ ...must(refused(ad, reason, now), 409), refusedBy: by }));

/** the admin's note that a refused advert's MON was sent back; nothing is sent from here, and the first note stands */
export const markReturned = (id: string, by?: string, now = Date.now()): Promise<Ad> =>
  change(id, (ad) => {
    const next = must(returned(ad, now), 409);
    return next === ad ? ad : { ...next, returnedBy: by };
  });

/* ─────────────────────────────── the board ─────────────────────────────── */

/** The adverts running now. Never throws: without the database the board shows the last ones it knew, or none. */
export async function liveAds(now = Date.now()): Promise<LiveAd[]> {
  const c = globalThis.__simpLiveAds;
  if (!c || now - c.at > LIVE_CACHE_MS || now < c.at) {
    let ads = c?.ads ?? [];
    try {
      const read = await kv().get<LiveAd[]>(K.live);
      ads = Array.isArray(read) ? read : [];
    } catch (e) {
      console.warn("[billboard] adverts not read:", (e as Error).message.slice(0, 160));
    }
    // a failure waits its ten minutes too: a database that is refusing requests isn't asked again at once
    globalThis.__simpLiveAds = { at: now, ads };
  }
  return globalThis.__simpLiveAds!.ads.filter((a) => isShowing(a, now));
}
