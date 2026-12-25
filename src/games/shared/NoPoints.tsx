"use client";
/**
 * A signed-in wallet that can't cover the smallest stake: say why, instead of leaving dead buttons,
 * and point at the portal where points are earned. Every game (the live arena and the solo tables)
 * shows the same line. Guests never see it: their pretend points have their own copy (GuestTrial).
 */
import Link from "next/link";
import { eligibleSentence } from "@/lib/eligible";
import { MONAD_CARD_ENABLED, POINTS_CONFIG } from "@/lib/points/config";
import { useShop } from "@/lib/shop/client";
import { useOfferOn } from "@/lib/shop/useOffer";
import { fmtPoints } from "./guest";
import type { Pay } from "./PayWith";

/** true when a signed-in wallet's real balance is below the game's smallest stake */
export function cantCoverMin(balance: number | null | undefined, minStake: number): boolean {
  return typeof balance === "number" && Number.isFinite(balance) && balance < minStake;
}

/** the Dirol ATM, once sales are open (src/lib/shop/client.ts) */
export function BuySPoints({ lead, linkClass = "tap" }: { lead: string; linkClass?: string }) {
  const { open } = useShop();
  const double = useOfferOn();
  if (!open) return null;
  return (
    <>
      {" "}
      {lead}{" "}
      <Link href="/atm" className={linkClass}>
        Dirol ATM
      </Link>
      {double ? ", each with a real Point on top." : "."}
    </>
  );
}

/** the stake is more than the balance it comes from, but there's something left: what to do about it */
export function ShortNote({ what, sp, linkClass = "tap" }: { what: "spin" | "bet"; sp: boolean; linkClass?: string }) {
  if (sp)
    return (
      <span data-short>
        Not enough sPoints for this {what}. Lower it, or switch to Points.
        <BuySPoints lead="More sPoints are at the" linkClass={linkClass} />
      </span>
    );
  return (
    <span data-short>
      Not enough points for this {what}. Lower it, or earn more in the{" "}
      <Link href="/portal" className={linkClass}>
        portal
      </Link>
      .
      <BuySPoints lead="sPoints are at the" linkClass={linkClass} />
    </span>
  );
}

/** the first sentence: none at all, or some but under the smallest stake */
export function noPointsLead(balance: number, minStake: number): string {
  return balance <= 0
    ? "No SIMP Points on this wallet yet."
    : `${fmtPoints(balance)} SIMP Points on this wallet: less than the smallest stake (${fmtPoints(minStake)}).`;
}

/**
 * "No SIMP Points on this wallet yet. Real points need … Earn them on the portal." The portal is a
 * link; `linkClass` styles it for the page it sits on. The list sentence (src/lib/eligible.ts) leaves
 * out the other ways in, so they're added: 50+ Monad transactions (and a Monad Card, once it's on)
 * earn too (src/lib/points/eligibility.ts).
 */
export function NoPointsNote({ balance, minStake, linkClass = "tap", pay }: { balance: number; minStake: number; linkClass?: string; /** the wallet's sPoints and whether they're chosen (PayWith.tsx) */ pay?: Pay }) {
  if (pay?.sp)
    return (
      <span data-no-points>
        {pay.sPoints <= 0 ? "No sPoints left on this wallet." : `${fmtPoints(pay.sPoints)} sPoints left: less than the smallest stake (${fmtPoints(minStake)}).`} Switch to Points to keep playing.
        <BuySPoints lead="More sPoints are at the" linkClass={linkClass} />
      </span>
    );
  if (pay && pay.sPoints >= minStake)
    return (
      <span data-no-points>
        {noPointsLead(balance, minStake)} You have {fmtPoints(pay.sPoints)} sPoints: switch to them to play.
      </span>
    );
  return (
    <span data-no-points>
      {noPointsLead(balance, minStake)} {eligibleSentence()} {MONAD_CARD_ENABLED ? "A Monad Card or " : ""}
      {POINTS_CONFIG.tx.activeUser}+ Monad transactions count too. Earn them on the{" "}
      <Link href="/portal" className={linkClass}>
        portal
      </Link>
      .
    </span>
  );
}
