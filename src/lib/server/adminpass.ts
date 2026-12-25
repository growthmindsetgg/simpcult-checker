import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { seal } from "./session";

/**
 * Admin by password: ADMIN_PASSWORD, set on Vercel only (never in this public repo). The right one
 * puts a sealed pass in an httpOnly cookie that only /api/admin receives. The seal covers the
 * password itself, so changing ADMIN_PASSWORD signs every browser out; removing it closes this door.
 * Guesses are limited in the login route. Signing in with an admin wallet works as before.
 */
export const ADMIN_COOKIE = "simp_admin";
const TTL_SEC = 60 * 60 * 12;

const password = () => process.env.ADMIN_PASSWORD?.trim() || null;
const digest = (v: string) => createHash("sha256").update(v).digest();
const mac = (exp: number, pw: string) => seal("simp-admin-v1", `${exp}\n${digest(pw).toString("hex")}`);

export const passwordSet = () => password() !== null;

const LONG = 16;
export const passwordLong = () => (password()?.length ?? 0) >= LONG;
let told = false;
/**
 * How many tries an hour the login route allows for everyone together. A long password can't be
 * guessed at any such pace, so there the number only has to stop a flood, not the owner. A short one
 * works too, but keeps the tight number.
 */
export function passwordTries(): number {
  if (passwordLong()) return 400;
  if (!told) console.warn(`[admin] ADMIN_PASSWORD is shorter than ${LONG} characters: tries stay tightly limited for everyone together. A longer one lifts that.`);
  told = true;
  return 40;
}

export function passwordMatches(guess: unknown): boolean {
  const pw = password();
  if (!pw || typeof guess !== "string" || guess.length > 200) return false;
  return timingSafeEqual(digest(guess.trim()), digest(pw));
}

export function sealPass(now = Date.now()): string {
  const pw = password();
  if (!pw) throw new Error("ADMIN_PASSWORD isn't set");
  const exp = Math.floor(now / 1000) + TTL_SEC;
  return `v1.${exp}.${mac(exp, pw)}`;
}

export function passValid(token: string | undefined | null, now = Date.now()): boolean {
  const pw = password();
  const m = /^v1\.(\d{10})\.([\w-]{43})$/.exec(token ?? "");
  if (!pw || !m || Number(m[1]) <= now / 1000) return false;
  try {
    return timingSafeEqual(digest(m[2]), digest(mac(Number(m[1]), pw)));
  } catch {
    return false; // no SESSION_SECRET (e.g. a preview deploy)
  }
}

const options = (maxAge: number) => ({ httpOnly: true, sameSite: "strict" as const, secure: process.env.NODE_ENV === "production", path: "/api/admin", maxAge });

export async function setPassCookie() {
  (await cookies()).set(ADMIN_COOKIE, sealPass(), options(TTL_SEC));
}
export async function clearPassCookie() {
  (await cookies()).set(ADMIN_COOKIE, "", options(0));
}
export async function hasPass(): Promise<boolean> {
  return passwordSet() && passValid((await cookies()).get(ADMIN_COOKIE)?.value);
}
