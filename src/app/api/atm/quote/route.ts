import { HOW_MUCH, isCoin, quoteQuery, rawAmount, readQuote } from "@/lib/atm/dirol";
import { askDirol, paused } from "@/lib/atm/server";
import { handle, HttpError, ok } from "@/lib/points/http";
import { clientIp, localLimit } from "@/lib/server/ratelimit";
import { toMon } from "@/lib/shop/prices";

export const dynamic = "force-dynamic";

const FRESH_MS = 15_000;
const seen = new Map<string, { at: number; price: { mon: number; impact: number } }>();

/**
 * ?coin=USDC&amount=10: what Dirol would pay for it now, in MON. Only the coin and the amount go to
 * Dirol, never who asked. Kept in memory: a price is no reason to touch the database.
 */
export const GET = handle(async (req: Request) => {
  const params = new URL(req.url).searchParams;
  const coin = params.get("coin");
  const raw = isCoin(coin) ? rawAmount(params.get("amount") ?? "", coin) : null;
  if (!isCoin(coin) || raw === null) throw new HttpError(400, HOW_MUCH, "bad_amount");
  const key = `${coin}:${raw}`;
  let known = seen.get(key);
  if (!known || Date.now() - known.at >= FRESH_MS) {
    if (!localLimit("atm", clientIp(req), 40, 60)) throw new HttpError(429, "That was a lot of price checks. Try again in a minute.", "too_many");
    const quote = readQuote(await askDirol(quoteQuery(coin, raw)), coin, raw);
    if (!quote) throw new HttpError(502, "Dirol didn’t give a price just now. Try again in a minute.", "no_quote");
    if (seen.size > 500) seen.clear();
    known = { at: Date.now(), price: { mon: toMon(quote.out), impact: quote.impact } };
    seen.set(key, known);
  }
  return ok({ ...known.price, open: !paused() });
});
