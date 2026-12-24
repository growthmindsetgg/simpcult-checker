import { isCoin, quoteQuery, rawAmount, readQuote } from "@/lib/atm/dirol";
import { handle, HttpError, ok } from "@/lib/points/http";
import { clientIp, localLimit } from "@/lib/server/ratelimit";
import { toMon } from "@/lib/shop/prices";

export const dynamic = "force-dynamic";

const FRESH_MS = 15_000;
const seen = new Map<string, { at: number; mon: number }>();

/**
 * ?coin=USDC&amount=10: what Dirol would pay for it now, in MON. Only the coin and the amount go to
 * Dirol, never who asked. Kept in memory: a price is no reason to touch the database.
 */
export const GET = handle(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const coin = params.get("coin");
  const raw = isCoin(coin) ? rawAmount(params.get("amount") ?? "", coin) : null;
  if (!isCoin(coin) || raw === null) throw new HttpError(400, "Enter an amount, like 10 or 12.50.", "bad_amount");
  const key = `${coin}:${raw}`;
  const known = seen.get(key);
  if (known && Date.now() - known.at < FRESH_MS) return ok({ mon: known.mon });
  if (!localLimit("atm", clientIp(req), 40, 60)) throw new HttpError(429, "That was a lot of price checks. Try again in a minute.", "too_many");
  const out = await fetch(quoteQuery(coin, raw), { signal: AbortSignal.timeout(6_000), cache: "no-store" })
    .then(async (r) => (r.ok ? readQuote(await r.json(), coin, raw) : null))
    .catch(() => null);
  if (out === null) throw new HttpError(502, "Dirol didn’t give a price just now. Its own page shows one.", "no_quote");
  if (seen.size > 500) seen.clear();
  seen.set(key, { at: Date.now(), mon: toMon(out) });
  return ok({ mon: toMon(out) });
});
