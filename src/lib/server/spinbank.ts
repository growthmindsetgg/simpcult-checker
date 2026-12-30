import "server-only";
import { randomUUID } from "node:crypto";
import { kv } from "./store";

/**
 * Slot spins bought with MON (99 MON for 40, src/lib/shop/prices.ts, SPINS). They wait here until the
 * free ones have run out, have no end date, and playlimit.ts decides when one is used.
 *
 * One hash per wallet: `b:<receipt line>` holds the spins of one payment, so asking twice for the same
 * payment adds them once; `u` counts the used ones. What is left is always worked out from the two.
 */
const KEEP_SEC = 10 * 365 * 86_400;
export const bankKey = (wallet: string) => `spins:bank:${wallet.toLowerCase()}`;

async function read(wallet: string): Promise<{ bought: number; used: number }> {
  const h = await kv().hgetall(bankKey(wallet));
  let bought = 0;
  for (const [f, v] of Object.entries(h ?? {})) if (f.startsWith("b:")) bought += Number(v) || 0;
  return { bought, used: Number(h?.u) || 0 };
}

/** add the spins of one payment; the same `ref` counts once */
export async function addSpins(wallet: string, spins: number, ref: string): Promise<void> {
  if (!Number.isSafeInteger(spins) || spins < 1) throw new Error("bad spins");
  await kv().hsetnx(bankKey(wallet), `b:${ref}`, spins);
}

/** bought spins still waiting */
export async function spinsLeft(wallet: string): Promise<number> {
  const { bought, used } = await read(wallet);
  return Math.max(0, bought - used);
}

/**
 * Take one: how many are left after it, or null when there was none. Of two requests side by side for
 * the last one the count lets one through, and the other's step is given back.
 */
export async function takeSpin(wallet: string): Promise<number | null> {
  const { bought, used } = await read(wallet);
  if (used >= bought) return null;
  const key = bankKey(wallet);
  const mine = await kv().hincr(key, "u", KEEP_SEC);
  if (mine <= bought) return bought - mine;
  await kv().hsetnx(key, `b:back:${randomUUID()}`, 1);
  return null;
}
