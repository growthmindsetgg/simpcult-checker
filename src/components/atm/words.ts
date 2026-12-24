import type { Done } from "@/lib/shop/settle";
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
  const adverts = got.items.filter((i) => i.product === "billboard").length;
  return [sPoints && `${whole(sPoints)} sPoints added.`, adverts && "Your billboard advert is paid for."].filter(Boolean).join(" ");
}
