"use client";
/**
 * A signed-in wallet that can't cover the smallest stake: say why, instead of leaving dead buttons,
 * and point at the portal where points are earned. Every game (the live arena and the solo tables)
 * shows the same line. Guests never see it: their pretend points have their own copy (GuestTrial).
 */
import Link from "next/link";
import { useId, useState } from "react";
import { eligibleSentence } from "@/lib/eligible";
import { MONAD_CARD_ENABLED, POINTS_CONFIG } from "@/lib/points/config";
import { useShop } from "@/lib/shop/client";
import { useOfferOn } from "@/lib/shop/useOffer";
import { fmtPoints } from "./guest";
import type { Pay } from "./PayWith";
import s from "./NoPoints.module.css";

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
    ? "You have no SIMP Points right now."
    : `You have ${fmtPoints(balance)} SIMP Points: the smallest stake is ${fmtPoints(minStake)}.`;
}

/**
 * What earns real points, folded away behind a key. A button and not <details>: the games' hint lines
 * are paragraphs. The list sentence (src/lib/eligible.ts) leaves out the other ways in, so they're
 * added: 50+ Monad transactions (and a Monad Card, once it's on) earn too (src/lib/points/eligibility.ts).
 */
function WhoEarns() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button type="button" className={s.more} aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
        Who earns real points?
      </button>
      <span id={id} className={s.list} hidden={!open}>
        {eligibleSentence()} {MONAD_CARD_ENABLED ? "A Monad Card or " : ""}
        {POINTS_CONFIG.tx.activeUser}+ Monad transactions count too.
      </span>
    </>
  );
}

/**
 * Where the stake and the play key stand, for a wallet that can't cover the smallest stake: the reason
 * in the stake's box, and one lit key in the play key's place. To the portal, or, when the other
 * balance can still play, over to that one. `boxClass` and `keyClass` are the game's own, so nothing
 * moves when the points run out. The rest of the story stays in the hint line (`NoPointsNote inSeat`).
 */
export function NoPointsSeat({ balance, minStake, pay, boxClass, keyClass }: { balance: number; minStake: number; pay: Pay; boxClass: string; keyClass: string }) {
  const other = pay.sp ? balance >= minStake : pay.sPoints >= minStake;
  const line = !pay.sp || !other ? noPointsLead(balance, minStake) : pay.sPoints <= 0 ? "You have no sPoints left." : `You have ${fmtPoints(pay.sPoints)} sPoints: the smallest stake is ${fmtPoints(minStake)}.`;
  const key = `btn btn-primary btn-xl ${keyClass} ${s.key}`;
  return (
    <>
      <div className={boxClass} data-no-points-seat>
        <p className={s.line} role="status">
          {line}
        </p>
      </div>
      {other ? (
        <button type="button" className={key} onClick={() => pay.choose(pay.sp ? "points" : "spoints")}>
          Play with {pay.sp ? "Points" : "sPoints"}
        </button>
      ) : (
        <Link href="/portal" className={key}>
          Earn points on the portal
        </Link>
      )}
    </>
  );
}

/**
 * "You have no SIMP Points right now. Earn them on the portal. Who earns real points?" The portal is a
 * link; `linkClass` styles it for the page it sits on. `inSeat`: NoPointsSeat already says the first
 * part, so only what it leaves out.
 */
export function NoPointsNote({
  balance,
  minStake,
  linkClass = "tap",
  pay,
  inSeat,
}: {
  balance: number;
  minStake: number;
  linkClass?: string;
  /** the wallet's sPoints and whether they're chosen (PayWith.tsx) */
  pay?: Pay;
  inSeat?: boolean;
}) {
  if (inSeat) {
    if (pay?.sp && balance >= minStake) return <BuySPoints lead="More sPoints are at the" linkClass={linkClass} />;
    if (pay && !pay.sp && pay.sPoints >= minStake) return <span data-no-points>You have {fmtPoints(pay.sPoints)} sPoints to play with.</span>;
    return (
      <span data-no-points>
        <WhoEarns />
      </span>
    );
  }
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
      {noPointsLead(balance, minStake)} {balance <= 0 ? "Earn them" : "Earn more"} on the{" "}
      <Link href="/portal" className={linkClass}>
        portal
      </Link>
      . <WhoEarns />
    </span>
  );
}
