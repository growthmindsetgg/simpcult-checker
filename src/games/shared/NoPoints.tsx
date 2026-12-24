"use client";
/**
 * A signed-in wallet that can't cover the smallest stake: say why, instead of leaving dead buttons,
 * and point at the portal where points are earned. Every game (the live arena and the solo tables)
 * shows the same line. Guests never see it: their pretend points have their own copy (GuestTrial).
 */
import Link from "next/link";
import { eligibleSentence } from "@/lib/eligible";
import { MONAD_CARD_ENABLED, POINTS_CONFIG } from "@/lib/points/config";
import { fmtPoints } from "./guest";

/** true when a signed-in wallet's real balance is below the game's smallest stake */
export function cantCoverMin(balance: number | null | undefined, minStake: number): boolean {
  return typeof balance === "number" && Number.isFinite(balance) && balance < minStake;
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
export function NoPointsNote({ balance, minStake, linkClass = "tap" }: { balance: number; minStake: number; linkClass?: string }) {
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
