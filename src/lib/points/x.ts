import "server-only";
import { readCapped } from "@/lib/server/capped";
import { POINTS_CONFIG } from "./config";
import { hasSimp, hasKeyword, oembedText } from "./xtext";

export { hasSimp, hasKeyword, oembedText };

/**
 * X (Twitter) helpers — no paid API.
 *
 *  - URL parsing: accepts x.com / twitter.com / mobile. / www. links to a
 *    status; normalises to the numeric status id (the global dedupe key).
 *  - Post time: decoded from the status id (snowflake), so we can reject old
 *    posts without calling X at all.
 *  - oEmbed: X's free public embed endpoint returns the author and post text
 *    for public posts. It is the only source of truth for who wrote a post
 *    (the handle in a link's path is not proof: X serves any status id under
 *    any handle). If it can't answer (rate limit, deleted, protected, endpoint
 *    down) the caller refuses with `cant_read` — there is no human fallback.
 *    oEmbed cuts long posts at about 280 characters ("…"), so only that much
 *    of a long post can be checked.
 */

export const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
const STATUS_RE =
  /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{1,25})(?:[/?#].*)?$/i;

export function normHandle(h: string): string {
  return h.trim().replace(/^@/, "");
}

export function parseStatusUrl(url: string): { handle: string; id: string; canonical: string } | null {
  const m = STATUS_RE.exec(url.trim());
  if (!m) return null;
  const handle = m[1];
  // one post, one number: zeros in front would make it look like another post
  const id = BigInt(m[2]).toString();
  if (handle.toLowerCase() === "i") return null; // x.com/i/status/… has no author
  return { handle, id, canonical: `https://x.com/${handle}/status/${id}` };
}

/** creation time encoded in a post id (ms since epoch) */
export function statusTime(id: string): number {
  return Number((BigInt(id) >> BigInt(22)) + BigInt(1288834974657));
}

export type OEmbed = { authorHandle: string; authorName: string; text: string };

/**
 * `ok: false` reasons: "gone" = X answered 403/404 (deleted, protected, or a
 * bad id); "unreachable" = timeout, 429, 5xx or a reply we couldn't parse.
 */
export type OEmbedResult = ({ ok: true } & OEmbed) | { ok: false; reason: "gone" | "unreachable" };

export async function readPost(url: string, timeoutMs: number = POINTS_CONFIG.x.oembedTimeoutMs): Promise<OEmbedResult> {
  const q = new URL(POINTS_CONFIG.x.oembedUrl);
  q.searchParams.set("url", url);
  q.searchParams.set("omit_script", "1");
  q.searchParams.set("dnt", "true");
  try {
    const r = await fetch(q, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
    if (r.status === 403 || r.status === 404) return { ok: false, reason: "gone" };
    if (!r.ok) return { ok: false, reason: "unreachable" };
    const d = JSON.parse(await readCapped(r, 1_000_000)) as { author_url?: string; author_name?: string; html?: string };
    const authorHandle = d.author_url?.split(/[/?#]/).filter(Boolean).pop() ?? "";
    if (!HANDLE_RE.test(authorHandle)) return { ok: false, reason: "unreachable" };
    return { ok: true, authorHandle, authorName: d.author_name ?? "", text: oembedText(d.html ?? "") };
  } catch {
    return { ok: false, reason: "unreachable" };
  }
}
