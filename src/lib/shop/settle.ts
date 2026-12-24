import type { Hex } from "viem";

/**
 * Payments this browser has sent and not collected yet. A payment is written down the moment the
 * wallet names it, before anything else can go wrong, and stays until the server has handed the goods
 * over: a closed tab, a lost connection or a slow chain can delay a purchase and never lose it.
 */
const KEY = "simp:shop:paid:v1";
export type Unclaimed = { tx: Hex; wallet: string; at: number };

const isUnclaimed = (v: unknown): v is Unclaimed => {
  const u = v as Unclaimed;
  return !!u && typeof u === "object" && /^0x[0-9a-f]{64}$/i.test(String(u.tx)) && typeof u.wallet === "string" && typeof u.at === "number";
};

export function unclaimed(): Unclaimed[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter(isUnclaimed) : [];
  } catch {
    return [];
  }
}
const write = (list: Unclaimed[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(-20)));
  } catch {
    // private window: the hash is still on the screen, and in the wallet's own history
  }
};
export const remember = (tx: Hex, wallet: string, at = Date.now()) => write([...unclaimed().filter((u) => u.tx !== tx), { tx, wallet: wallet.toLowerCase(), at }]);
export const forget = (tx: Hex) => write(unclaimed().filter((u) => u.tx !== tx));

export type Item = { product: "spoints" | "billboard"; mon: number; sPoints?: number };
export type ClaimAnswer = { status: "pending" } | { status: "done"; items: Item[]; purse: { balance: number; sPoints: number } };
export type Done = Extract<ClaimAnswer, { status: "done" }>;

/** these answers never change, so there is nothing left to collect */
const FINAL = new Set([400, 404, 422]);
/** the server or the line is down, or too busy: the payment is fine, ask again */
const passing = (status: number) => status === 0 || status === 429 || status >= 500;

/**
 * Ask for the goods until the server hands them over. Returns null when it is still too early after
 * all the tries (the payment stays written down). Throws the server's own words when it says no.
 */
export async function collect(
  tx: Hex,
  { ask, wait, tries = 40 }: { ask(tx: Hex): Promise<ClaimAnswer>; wait(ms: number): Promise<void>; tries?: number },
): Promise<Done | null> {
  for (let n = 0; n < tries; n++) {
    if (n > 0) await wait(n < 10 ? 1_500 : 4_000);
    try {
      const got = await ask(tx);
      if (got.status === "done") {
        forget(tx);
        return got;
      }
    } catch (e) {
      const status = (e as { status?: number }).status ?? 0;
      if (passing(status)) continue;
      if (FINAL.has(status)) forget(tx);
      throw e;
    }
  }
  return null;
}
