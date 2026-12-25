import "server-only";
import { randomBytes } from "node:crypto";
import { POINTS_CONFIG } from "./config";
import { normAddr } from "./ledger";
import { store } from "./store";
import { K } from "./keys";
import { HttpError } from "./http";
import { HANDLE_RE, normHandle, parseStatusUrl, readPost } from "./x";
import { nftBalance } from "./chain";
import { notEligible, walletProfile } from "./eligibility";
import { withinLimit } from "./limit";

/**
 * The profile's X handle: one handle ⇄ one wallet, proven once.
 *
 * 1. claim: the wallet names its handle and gets a one-time `simp-xxxxxx` code.
 * 2. verify: it posts the code from that handle and pastes the link. X's free
 *    oEmbed must say the post is by that handle and contains the code; then
 *    the handle is verified and belongs to this wallet.
 * 3. release: the wallet lets the handle go. Another wallet can't verify it
 *    for `releaseCooldownDays`, so one X account can't hop from wallet to
 *    wallet farming posts. The same wallet can re-verify at once.
 *
 * Only a verified handle can submit X posts (submissions.ts). Verifying
 * reserves a handle, so it is for wallets in the season only (holders, card
 * holders, active Monad users) and rate-limited per wallet. The verification
 * post's status id is burnt, so the code post can't also earn points.
 */

export type XHandle = {
  handle: string;
  verified: boolean;
  code: string;
  /** last change (claim or verification) */
  at: number;
  verifiedAt?: number;
  /** the X display name oEmbed reported at verification */
  name?: string;
  /** status id of the post that proved it: X shows the account's present name on it, also after a rename */
  post?: string;
};

type Released = { by: string; at: number };

export async function getHandle(addr: string): Promise<XHandle | null> {
  return store().get<XHandle>(K.xHandle(normAddr(addr)));
}

/** a verified handle this wallet still owns (the only kind that can post) */
export async function verifiedHandle(addr: string): Promise<XHandle | null> {
  const a = normAddr(addr);
  const h = await getHandle(a);
  if (!h?.verified) return null;
  return (await store().get<string>(K.xOwner(h.handle))) === a ? h : null;
}

const COOLDOWN_SEC = () => POINTS_CONFIG.x.releaseCooldownDays * 86_400;

/** throws if another wallet released this handle less than the cooldown ago */
async function assertNotCooling(a: string, handle: string) {
  const r = await store().get<Released>(K.xReleased(handle));
  // the key's TTL ends the cooldown; the timestamp check is a backstop
  if (r && r.by !== a && Date.now() < r.at + COOLDOWN_SEC() * 1000) {
    const days = Math.max(1, Math.ceil((r.at + COOLDOWN_SEC() * 1000 - Date.now()) / 86_400_000));
    throw new HttpError(
      409,
      `@${handle} was just released by another wallet. It can be verified again in ${days} day${days === 1 ? "" : "s"}.`,
      "handle_cooling",
    );
  }
}

/** drop this wallet's hold on a verified handle and start its cooldown */
async function letGo(a: string, h: XHandle) {
  if (!h.verified) return;
  if ((await store().get<string>(K.xOwner(h.handle))) !== a) return;
  await store().del(K.xOwner(h.handle));
  await store().set(K.xReleased(h.handle), { by: a, at: Date.now() } satisfies Released, { ex: COOLDOWN_SEC() });
}

export async function claimHandle(addr: string, raw: string): Promise<XHandle> {
  const a = normAddr(addr);
  const handle = normHandle(raw ?? "");
  if (!HANDLE_RE.test(handle)) throw new HttpError(400, "That doesn’t look like an X handle.", "bad_handle");

  const owner = await store().get<string>(K.xOwner(handle));
  if (owner && owner !== a) throw new HttpError(409, `@${handle} is already verified by another wallet.`, "handle_taken");
  await assertNotCooling(a, handle);

  const cur = await getHandle(a);
  if (cur && cur.handle.toLowerCase() === handle.toLowerCase()) return cur;
  if (cur) await letGo(a, cur); // switching handles releases the old one

  const next: XHandle = {
    handle,
    verified: false,
    code: `simp-${randomBytes(3).toString("hex")}`,
    at: Date.now(),
  };
  await store().set(K.xHandle(a), next);
  return next;
}

export async function verifyHandle(addr: string, url: string): Promise<XHandle> {
  const a = normAddr(addr);
  const cur = await getHandle(a);
  if (!cur) throw new HttpError(400, "Add your X handle first.", "no_handle");
  if (cur.verified) return cur;

  const parsed = parseStatusUrl(url ?? "");
  if (!parsed) throw new HttpError(400, "Paste the link to your post (x.com/you/status/…).", "bad_url");

  const nfts = await nftBalance(a as `0x${string}`).catch(() => 0);
  if (nfts < 1) {
    const p = await walletProfile(a);
    if (p.category === "none") throw notEligible(p);
  }
  if (!(await withinLimit("xverify", a, POINTS_CONFIG.x.verifyTriesPer10Min, 600))) {
    throw new HttpError(429, "Too many tries. Wait a few minutes and try again.", "rate_limited");
  }
  await assertNotCooling(a, cur.handle);

  const o = await readPost(parsed.canonical);
  if (!o.ok) {
    throw o.reason === "gone"
      ? new HttpError(
          422,
          "X can’t show that post. Check it’s public and not deleted, then try again in a minute.",
          "cant_read",
        )
      : new HttpError(503, "Couldn’t read that post from X right now. Try again in a minute.", "cant_read");
  }
  if (o.authorHandle.toLowerCase() !== cur.handle.toLowerCase()) {
    throw new HttpError(400, `That post is by @${o.authorHandle}, not @${cur.handle}.`, "not_your_handle");
  }
  if (!o.text.toLowerCase().includes(cur.code.toLowerCase())) {
    throw new HttpError(400, `Couldn’t find ${cur.code} in that post.`, "code_missing");
  }

  const reserved = await store().set(K.xOwner(cur.handle), a, { nx: true });
  if (!reserved && (await store().get<string>(K.xOwner(cur.handle))) !== a) {
    throw new HttpError(409, `@${cur.handle} is already verified by another wallet.`, "handle_taken");
  }
  // the code post says "simp-…": burn its id so it can't also be submitted for points
  await store().set(K.tweet(parsed.id), `verify:${a}`, { nx: true });
  const next: XHandle = {
    ...cur,
    handle: o.authorHandle, // X's casing
    verified: true,
    at: Date.now(),
    verifiedAt: Date.now(),
    post: parsed.id,
    ...(o.authorName ? { name: o.authorName.slice(0, 50) } : {}),
  };
  await store().set(K.xHandle(a), next);
  return next;
}

/** let the handle go; it can't be verified by another wallet for the cooldown */
export async function releaseHandle(addr: string): Promise<void> {
  const a = normAddr(addr);
  const cur = await getHandle(a);
  if (!cur) throw new HttpError(400, "There’s no X handle on this profile.", "no_handle");
  await letGo(a, cur);
  await store().del(K.xHandle(a));
}
