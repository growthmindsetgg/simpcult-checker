import { assertSameOrigin, handle, HttpError, ok, readJson } from "@/lib/points/http";
import { clearPassCookie, passwordMatches, passwordSet, setPassCookie } from "@/lib/server/adminpass";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";

export const dynamic = "force-dynamic";

/** POST { password } → admin on this browser for 12 hours. Every try counts, right or wrong. */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  if (!passwordSet()) throw new HttpError(409, "The admin password isn’t set up yet. Sign in with an admin wallet.", "not_set");
  // per visitor, then for everyone together, so guessing from many addresses doesn't help
  if (!(await rateLimit("admin-login", clientIp(req), 5, 15 * 60)) || !(await rateLimit("admin-login", "all", 40, 60 * 60))) {
    throw new HttpError(429, "Too many tries. Wait a while, or sign in with an admin wallet.", "too_many");
  }
  const { password } = await readJson<{ password?: unknown }>(req);
  if (!passwordMatches(password)) {
    console.warn("[admin] wrong password from", clientIp(req));
    throw new HttpError(401, "That password isn’t right.", "wrong_password");
  }
  await setPassCookie();
  console.log("[admin] password sign-in from", clientIp(req));
  return ok({ ok: true });
});

/** forget this browser */
export const DELETE = handle(async (req: Request) => {
  assertSameOrigin(req);
  await clearPassCookie();
  return ok({ ok: true });
});
