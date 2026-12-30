import { PRICE_MON } from "@/lib/billboard/rules";
import { waitLine } from "@/components/billboard/words";
import { strayAdvert, waitingAdvert, type Done } from "@/lib/shop/settle";
import type { BuyStep } from "@/lib/shop/client";
import { toMon } from "@/lib/shop/prices";
import type { SwapStep } from "@/lib/atm/useSwap";

export const whole = (n: number) => n.toLocaleString("en-US");
/** MON for reading: no more digits than help */
export const monText = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 1_000 ? 0 : n >= 10 ? 2 : 4 });
/** the same, for a promised minimum: rounded down, never up */
export const monFloor = (wei: bigint) => {
  const n = toMon(wei);
  const digits = n >= 1_000 ? 0 : n >= 10 ? 2 : 4;
  return monText(Math.floor(n * 10 ** digits) / 10 ** digits);
};

export const STEP: Partial<Record<BuyStep, string>> = {
  quoting: "Checking the price…",
  wallet: "Confirm in your wallet…",
  confirming: "Waiting for Monad…",
  delivering: "Counting out your sPoints…",
};

export const SWAP_STEP: Partial<Record<SwapStep, string>> = {
  checking: "Checking the swap…",
  allow: "1 of 2: open your wallet…",
  allowing: "Waiting for Monad…",
  swap: "Confirm in your wallet…",
  swapping: "Swapping…",
  taking: "Taking the permission back…",
};

/** the sPoints a payment brought, and the Points that came with them */
export const broughtBy = (got: Done) => ({
  sPoints: got.items.reduce((n, i) => n + (i.sPoints ?? 0), 0),
  points: got.items.reduce((n, i) => n + (i.points ?? 0), 0),
});

/** what a payment brought, in one line */
export function gotLine(got: Done): string {
  const { sPoints, points } = broughtBy(got);
  const advert = got.items.some((i) => i.advert === "paid");
  const wait = waitingAdvert(got)?.wait;
  const stray = strayAdvert(got);
  const spins = got.items.reduce((n, i) => n + (i.spins ?? 0), 0);
  return [
    sPoints && `${whole(sPoints)} sPoints${points ? ` and ${whole(points)} Points` : ""} added.`,
    spins && `${whole(spins)} slot spins added. They start when your free ones run out.`,
    advert && "Your billboard advert is paid for.",
    wait && waitLine(wait),
    stray?.advert === "small" && `We got ${monText(stray.mon)} MON. An advert costs ${whole(PRICE_MON)} MON, so this bought nothing. Message us on X about it.`,
    stray && stray.advert !== "small" && `We got ${monText(stray.mon)} MON, but it can’t be used for an advert. An admin will send it back.`,
  ]
    .filter(Boolean)
    .join(" ");
}
