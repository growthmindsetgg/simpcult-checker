import { PRICE_MON } from "@/lib/billboard/rules";
import { strayAdvert, type Done } from "@/lib/shop/settle";
import type { BuyStep } from "@/lib/shop/client";

export const whole = (n: number) => n.toLocaleString("en-US");
/** MON for reading: no more digits than help */
export const monText = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 1_000 ? 0 : n >= 10 ? 2 : 4 });

export const STEP: Partial<Record<BuyStep, string>> = {
  quoting: "Checking the price…",
  wallet: "Confirm in your wallet…",
  confirming: "Waiting for Monad…",
  delivering: "Counting out your sPoints…",
};

/** what a payment brought, in one line */
export function gotLine(got: Done): string {
  const sPoints = got.items.reduce((n, i) => n + (i.sPoints ?? 0), 0);
  const advert = got.items.some((i) => i.advert === "paid");
  const stray = strayAdvert(got);
  return [
    sPoints && `${whole(sPoints)} sPoints added.`,
    advert && "Your billboard advert is paid for.",
    stray?.advert === "small" && `We got ${monText(stray.mon)} MON. An advert costs ${whole(PRICE_MON)} MON, so this bought nothing. Message us on X about it.`,
    stray && stray.advert !== "small" && `We got ${monText(stray.mon)} MON, but it can’t be used for an advert. An admin will send it back.`,
  ]
    .filter(Boolean)
    .join(" ");
}
