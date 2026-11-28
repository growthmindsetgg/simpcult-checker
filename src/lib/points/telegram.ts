import "server-only";
import { telegramLink } from "@/lib/server/telegram";

/**
 * Read-only Telegram link status for the 3x activity bonus. The link store
 * belongs to src/lib/server/telegram.ts (not ours to edit): any link it
 * returns counts as bound, "declared" (self-confirmed @handle) or "bot"
 * alike. Never `linkedUsers()`: that SCANs every key.
 * A failed read counts as "not bound" so a payout never fails over it.
 */
export async function telegramBound(address: string): Promise<boolean> {
  try {
    return (await telegramLink(address.toLowerCase())) !== null;
  } catch {
    return false;
  }
}

/** the Telegram link for the profile panel (read-only); null when unbound or unreadable */
export async function telegramProfile(address: string): Promise<{ handle: string; method: "declared" | "bot" } | null> {
  try {
    const l = await telegramLink(address.toLowerCase());
    return l ? { handle: l.handle, method: l.method } : null;
  } catch {
    return null;
  }
}
