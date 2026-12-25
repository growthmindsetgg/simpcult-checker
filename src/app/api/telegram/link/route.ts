import { getSession } from "@/lib/server/session";
import { nftBalance } from "@/lib/server/chain";
import { botConfigured, canTakeOver, declareHandle, normalizeHandle, removeTelegram, telegramLink } from "@/lib/server/telegram";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";
import { crossSite, fail, guard, json, tooMany } from "@/lib/server/http";
import { clearRemoved, isHandleBlocked, setPublicName, syncPublicName } from "@/lib/points/telegram";
import type { NameChoice } from "@/lib/points/names";

export const dynamic = "force-dynamic";

/**
 * The verified wallet's telegram link (optional; it earns 3x points).
 *   GET    → { link: { handle, method, at } | null, bot, holder }
 *   POST   { handle } → declare or change the handle ("this is my telegram"). When
 *          another wallet has it, `takeOver` says whether its owner can still get it
 *          with the bot (POST /api/telegram/verify { handle })
 *   DELETE → remove it (and the bot link / chat seat, if any)
 *   PATCH  { name: "telegram" | "x" | "wallet" } → which name everyone sees for
 *          this wallet: its Telegram, its verified X, or its wallet address
 *          (src/lib/points/names.ts). Once the bot runs, turning Telegram on or
 *          off sets the bonus and changes once per 24 hours. Older pages send
 *          { show: boolean }: Telegram or the wallet address.
 * `bot` says whether the optional "verify with the bot" upgrade is available.
 */
const busy = () => fail(409, "another change to your telegram is still being saved. try again in a moment.");

export const GET = guard(async () => {
  const s = await getSession();
  if (!s) return fail(401, "verify your wallet first");
  const [link, balance] = await Promise.all([telegramLink(s.address), nftBalance(s.address).catch(() => s.balance)]);
  return json({ link, bot: botConfigured(), holder: balance > 0 });
});

export const POST = guard(async (req: Request) => {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  const s = await getSession();
  if (!s) return fail(401, "verify your wallet first");
  if (!(await rateLimit("tg-link", s.address.toLowerCase(), 10, 600)) || !(await rateLimit("tg-link-ip", clientIp(req), 30, 600))) {
    return tooMany("too many changes. wait a few minutes and try again.");
  }
  const body = (await req.json().catch(() => null)) as { handle?: unknown; username?: unknown } | null;
  const handle = normalizeHandle(body?.handle ?? body?.username);
  if (!handle) {
    return fail(400, "telegram usernames are 5–32 letters, digits or underscores, start with a letter and don’t end with _");
  }
  if (await isHandleBlocked(s.address, handle)) {
    return fail(409, `an admin removed @${handle} from this wallet. add your own handle, or ask an admin if that was a mistake`);
  }
  const r = await declareHandle(s.address, handle);
  if (!r.ok && r.reason === "busy") return busy();
  if (!r.ok) return json({ error: `@${handle} is already linked to another wallet`, takeOver: botConfigured() && (await canTakeOver(s.address, handle)) }, 409);
  await clearRemoved(s.address);
  await syncPublicName(s.address);
  return json({ link: r.link, bot: botConfigured() });
});

export const DELETE = guard(async (req: Request) => {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  const s = await getSession();
  if (!s) return fail(401, "verify your wallet first");
  if (!(await rateLimit("tg-link", s.address.toLowerCase(), 10, 600))) return tooMany("too many changes. wait a few minutes and try again.");
  if (!(await removeTelegram(s.address))) return busy();
  await syncPublicName(s.address); // a verified X name may take over
  return json({ link: null });
});

export const PATCH = guard(async (req: Request) => {
  if (crossSite(req)) return fail(403, "cross-site request refused");
  const s = await getSession();
  if (!s) return fail(401, "verify your wallet first");
  if (!(await rateLimit("tg-show", s.address.toLowerCase(), 10, 600))) return tooMany("too many changes. wait a few minutes and try again.");
  const body = (await req.json().catch(() => null)) as { name?: unknown; show?: unknown } | null;
  const choice = typeof body?.show === "boolean" ? (body.show ? "telegram" : "wallet") : body?.name;
  if (choice !== "telegram" && choice !== "x" && choice !== "wallet") return fail(400, 'send { name: "telegram" }, { name: "x" } or { name: "wallet" }');
  const r = await setPublicName(s.address, choice satisfies NameChoice);
  if (!r.ok) {
    if (r.reason === "no_link") return fail(409, "add your telegram username first");
    if (r.reason === "no_x") return fail(409, "verify your X handle first");
    if (r.reason === "reserved") return fail(409, "that's a team handle: an admin has to confirm it before it can be shown");
    if (r.reason === "cooldown") {
      const at = new Date(r.retryAt ?? Date.now()).toISOString().slice(0, 16).replace("T", " ");
      return fail(429, `you can change this once a day. next change from ${at} UTC`);
    }
    return fail(409, "not changed");
  }
  return json({ name: choice, show: r.pref.show, changedAt: r.pref.at });
});
