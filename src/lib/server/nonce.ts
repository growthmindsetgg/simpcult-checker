import "server-only";
import { cookies } from "next/headers";
import { timingSafeEqual } from "node:crypto";
import { getAddress, type Address } from "viem";
import { kv } from "./store";
import { newNonce, seal } from "./session";
import { isLimitError } from "./usage";

/**
 * Sign-in nonces, bound to the browser that asked for them.
 *
 * A nonce on its own proves nothing about who presents it: in the
 * self-transaction flow it sits in public calldata, so anyone watching the
 * chain could replay `{hash, nonce}`. Issuing a nonce therefore also sets an
 * httpOnly cookie with the nonce's record (when it ends, the address it is
 * for), sealed with the session key and tied to that one nonce. Only a request
 * carrying that cookie can spend the nonce.
 *
 * Giving a nonce out costs the database nothing; spending one is a single
 * set-if-absent there, so of any number of requests at most one succeeds, and
 * the mark outlives the longest nonce.
 *
 * One live nonce per browser: issuing a new one replaces the cookie, which
 * orphans any nonce issued before it.
 *
 * While the database refuses everything (its plan's limit), sign-in goes on without it: "only once"
 * is then kept per server instance and by deleting the cookie, instead of across all of them.
 * Holding that cookie and the wallet's signature is what signing in takes anyway, so a repeat gains
 * nothing the first use didn't.
 */

export const NONCE_COOKIE = "simp_nonce";
/** a signature happens in seconds */
export const SIWE_NONCE_TTL_SEC = 300;
/**
 * a self-transaction is typed into another wallet app, sent, mined and pasted
 * back, so it gets longer. verify-tx still refuses transactions older than 30 min.
 */
export const TX_NONCE_TTL_SEC = 900;
export const NONCE_RE = /^[0-9a-f]{32}$/;

/** what a nonce was issued for: the checksummed address, for send-and-set only */
export type NonceRecord = { a?: Address };

/**
 * New single-use nonce tied to this browser's nonce cookie. With an address
 * it is a self-transaction nonce (15 min) that only verifies a transaction
 * sent from that address; without one it is a SIWE nonce (5 min).
 */
export async function issueNonce(address?: Address): Promise<{ nonce: string; expiresAt: number }> {
  const c = await cookies();
  const ttl = address ? TX_NONCE_TTL_SEC : SIWE_NONCE_TTL_SEC;
  const nonce = newNonce();
  const expiresAt = Date.now() + ttl * 1000;
  c.set(NONCE_COOKIE, sealNonce(nonce, address ? { a: getAddress(address) } : {}, expiresAt), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/auth",
    maxAge: ttl,
  });
  return { nonce, expiresAt };
}

const SEALED_RE = /^v1\.(\d{13})\.(0x[0-9a-fA-F]{40})?\.([A-Za-z0-9_-]{20,100})$/;
const sealed = (nonce: string, exp: number, a: string) => seal("simp-nonce-v1", `${nonce}|${exp}|${a}`);

export function sealNonce(nonce: string, rec: NonceRecord, exp: number): string {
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
  return m[2] ? { a: m[2] as Address } : {};
}

/** nonces this instance has seen spent while the database refused: nonce → when it expires anyway */
const spent = new Map<string, number>();
function spendSealed(nonce: string, now = Date.now()): boolean {
  for (const [k, exp] of spent) if (exp <= now) spent.delete(k);
  if (spent.has(nonce)) return false;
  spent.set(nonce, now + TX_NONCE_TTL_SEC * 1000);
  return true;
}

const rawCookie = async () => (await cookies()).get(NONCE_COOKIE)?.value;

/**
 * Look at a nonce without spending it. Returns the record only for the
 * browser it was issued to. Used to run slow chain checks first, so a hash
 * pasted a few seconds early doesn't burn a nonce that's already on chain,
 * and to check a signature before anything is written.
 */
export async function peekNonce(nonce: string): Promise<NonceRecord | null> {
  if (!NONCE_RE.test(nonce)) return null;
  return openNonce(await rawCookie(), nonce);
}

/**
 * Spend a nonce. True only for the browser it was issued to, and only once.
 * The cookie is compared BEFORE the nonce is deleted, so someone who merely
 * knows a nonce can't burn it for its owner.
 */
export async function consumeNonce(nonce: string): Promise<boolean> {
  if (!NONCE_RE.test(nonce) || !openNonce(await rawCookie(), nonce)) return false;
  let first: boolean;
  try {
    first = await kv().setnx(`nonce:used:${nonce}`, 1, TX_NONCE_TTL_SEC); // true only the first time
  } catch (e) {
    if (!isLimitError(e)) throw e; // no answer: the browser keeps its nonce and can try again
    first = spendSealed(nonce);
  }
  (await cookies()).delete({ name: NONCE_COOKIE, path: "/api/auth" });
  return first;
}
