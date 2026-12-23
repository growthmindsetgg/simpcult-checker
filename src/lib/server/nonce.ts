import "server-only";
import { cookies } from "next/headers";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getAddress, type Address } from "viem";
import { kv } from "./store";
import { newNonce, seal } from "./session";
import { isLimitError } from "./usage";

/**
 * Sign-in nonces, bound to the browser that asked for them.
 *
 * A nonce on its own proves nothing about who presents it: in the
 * self-transaction flow it sits in public calldata, so anyone watching the
 * chain could replay `{hash, nonce}`. Issuing a nonce therefore also sets a
 * random httpOnly cookie, and the nonce is stored with that cookie's hash.
 * Only a request carrying the same cookie can spend the nonce, and spending
 * is an atomic get-and-delete, so at most one request ever succeeds.
 *
 * One live nonce per browser: issuing a new one replaces the cookie, which
 * orphans any nonce issued before it.
 *
 * While the database refuses everything (its plan's limit), sign-in goes on without it: the record
 * travels in the same httpOnly cookie, sealed with the session key and tied to that one nonce. It
 * is still bound to the browser and still expires; "only once" is then kept per server instance and
 * by deleting the cookie, instead of across all of them. Holding that cookie and the wallet's
 * signature is what signing in takes anyway, so a repeat gains nothing the first use didn't.
 */

export const NONCE_COOKIE = "simp_nonce";
/** a signature happens in seconds */
export const SIWE_NONCE_TTL_SEC = 300;
/**
 * a self-transaction is typed into another wallet app, sent, mined and pasted
 * back, so it gets longer. verify-tx still refuses transactions older than 30 min.
 */
export const TX_NONCE_TTL_SEC = 900;
const COOKIE_RE = /^[0-9a-f]{64}$/;
export const NONCE_RE = /^[0-9a-f]{32}$/;

export type NonceRecord = {
  /** issued at (ms) */
  t: number;
  /** sha256(cookie), hex */
  c: string;
  /** checksummed address the nonce was issued for (send-and-set only) */
  a?: Address;
};

const digest = (v: string) => createHash("sha256").update(v).digest();
const matches = (rec: NonceRecord | null, cookie: string) =>
  !!rec && typeof rec.c === "string" && rec.c.length === 64 && timingSafeEqual(Buffer.from(rec.c, "hex"), digest(cookie));

/**
 * New single-use nonce tied to this browser's nonce cookie. With an address
 * it is a self-transaction nonce (15 min) that only verifies a transaction
 * sent from that address; without one it is a SIWE nonce (5 min).
 */
export async function issueNonce(address?: Address): Promise<{ nonce: string; expiresAt: number }> {
  const c = await cookies();
  const ttl = address ? TX_NONCE_TTL_SEC : SIWE_NONCE_TTL_SEC;
  // always a fresh value: reusing one the browser sent would let anyone who can
  // plant a cookie choose the secret the nonce is bound to
  const cookie = randomBytes(32).toString("hex");
  const nonce = newNonce();
  const t = Date.now();
  const rec: NonceRecord = { t, c: digest(cookie).toString("hex"), ...(address ? { a: getAddress(address) } : {}) };
  let value = cookie;
  try {
    await kv().set(`nonce:${nonce}`, rec, ttl);
  } catch (e) {
    if (!isLimitError(e)) throw e;
    value = sealNonce(nonce, rec, t + ttl * 1000);
  }
  c.set(NONCE_COOKIE, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth",
    maxAge: ttl,
  });
  return { nonce, expiresAt: t + ttl * 1000 };
}

const SEALED_RE = /^v1\.(\d{13})\.(0x[0-9a-fA-F]{40})?\.([A-Za-z0-9_-]{20,100})$/;
const sealed = (nonce: string, exp: number, a: string) => seal("simp-nonce-v1", `${nonce}|${exp}|${a}`);

export function sealNonce(nonce: string, rec: Pick<NonceRecord, "a">, exp: number): string {
  return `v1.${exp}.${rec.a ?? ""}.${sealed(nonce, exp, rec.a ?? "")}`;
}

/** the record a sealed cookie carries for this nonce, or null (another nonce, tampered with, expired) */
export function openNonce(cookie: string | undefined, nonce: string, now = Date.now()): NonceRecord | null {
  const m = cookie ? SEALED_RE.exec(cookie) : null;
  if (!m) return null;
  const exp = Number(m[1]);
  const want = Buffer.from(sealed(nonce, exp, m[2] ?? ""));
  const got = Buffer.from(m[3]);
  if (want.length !== got.length || !timingSafeEqual(want, got) || exp <= now || exp > now + TX_NONCE_TTL_SEC * 1000) return null;
  return { t: now, c: "", ...(m[2] ? { a: m[2] as Address } : {}) };
}

/** sealed nonces this instance has seen spent: nonce → when it expires anyway */
const spent = new Map<string, number>();
function spendSealed(nonce: string, now = Date.now()): boolean {
  for (const [k, exp] of spent) if (exp <= now) spent.delete(k);
  if (spent.has(nonce)) return false;
  spent.set(nonce, now + TX_NONCE_TTL_SEC * 1000);
  return true;
}

const rawCookie = async () => (await cookies()).get(NONCE_COOKIE)?.value;

async function nonceCookie(): Promise<string | null> {
  const cookie = (await cookies()).get(NONCE_COOKIE)?.value;
  return cookie && COOKIE_RE.test(cookie) ? cookie : null;
}

/**
 * Look at a nonce without spending it. Returns the record only for the
 * browser it was issued to. Used to run slow chain checks first, so a hash
 * pasted a few seconds early doesn't burn a nonce that's already on chain.
 */
export async function peekNonce(nonce: string): Promise<NonceRecord | null> {
  if (!NONCE_RE.test(nonce)) return null;
  const own = openNonce(await rawCookie(), nonce);
  if (own) return own;
  const cookie = await nonceCookie();
  if (!cookie) return null;
  const rec = await kv().get<NonceRecord>(`nonce:${nonce}`);
  return matches(rec, cookie) ? rec : null;
}

/**
 * Spend a nonce. True only for the browser it was issued to, and only once.
 * The cookie is compared BEFORE the nonce is deleted, so someone who merely
 * knows a nonce can't burn it for its owner.
 */
export async function consumeNonce(nonce: string): Promise<boolean> {
  if (!NONCE_RE.test(nonce)) return false;
  if (openNonce(await rawCookie(), nonce)) {
    (await cookies()).delete({ name: NONCE_COOKIE, path: "/api/auth" });
    return spendSealed(nonce);
  }
  const cookie = await nonceCookie();
  if (!cookie) return false;
  const key = `nonce:${nonce}`;
  if (!matches(await kv().get<NonceRecord>(key), cookie)) return false;
  // atomic get-and-delete: of any concurrent requests, exactly one gets the record
  return matches(await kv().take<NonceRecord>(key), cookie);
}
