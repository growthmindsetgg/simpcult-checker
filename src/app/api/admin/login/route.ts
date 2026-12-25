import { assertSameOrigin, handle, HttpError, ok, readJson } from "@/lib/points/http";
import { clearPassCookie, passwordLong, passwordMatches, passwordSet, passwordTries, setPassCookie } from "@/lib/server/adminpass";
import { clientIp, rateLimit } from "@/lib/server/ratelimit";
import { isLimitError } from "@/lib/server/usage";

export const dynamic = "force-dynamic";

/**
 * One more try, counted in the database. While that refuses everything, this instance's own count is
 * enough for a long password: the owner may have no other way in, and wants the usage page then. A
 * short one waits for the database.
 */
async function mayTry(req: Request): Promise<boolean> {
  const strict = !passwordLong();
  try {
    // per visitor, then for everyone together, so guessing from many addresses doesn't help
    return (
      (await rateLimit("admin-login", clientIp(req), 5, 15 * 60, { strict })) &&
      (await rateLimit("admin-login", "all", passwordTries(), 60 * 60, { strict }))
    );
  } catch (e) {
    if (!isLimitError(e)) throw e;
    throw new HttpError(503, "The password can’t be checked right now. Sign in with an admin wallet, or try again later.", "storage-limit");
  }
}

/** POST { password } → admin on this browser for 12 hours. Every try counts, right or wrong. */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  if (!passwordSet()) throw new HttpError(409, "The admin password isn’t set up yet. Sign in with an admin wallet.", "not_set");
  if (!(await mayTry(req))) {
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
