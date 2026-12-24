"use client";
/**
 * "Points | sPoints": which balance the next stake comes from. It takes the place of the balance
 * label on every game, and only shows to a wallet that has sPoints (or has just played its last
 * ones, so the change back to Points is the player's own tap, never a silent one).
 */
import { useEffect, useRef, useSyncExternalStore } from "react";
import s from "./PayWith.module.css";
import { payWith, type PayWith as Choice, type Purse } from "./purse";

const serverSide = (): Choice => "points";

export type Pay = {
  /** the next stake comes from sPoints */
  sp: boolean;
  /** show the switch */
  offer: boolean;
  sPoints: number;
  choose: (c: Choice) => void;
};

/** `purse`: the wallet's balances, null until the server has answered; `off`: a guest or a demo (pretend points only) */
export function usePayWith(purse: Pick<Purse, "sPoints"> | null, off = false): Pay {
  const choice = useSyncExternalStore(payWith.subscribe, payWith.get, serverSide);
  const sPoints = purse?.sPoints ?? 0;
  // arriving with none left from an earlier visit: back to Points before anything is staked
  const seen = useRef(false);
  const known = purse !== null && !off;
  useEffect(() => {
    if (!known || seen.current) return;
    seen.current = true;
    if (sPoints <= 0) payWith.set("points");
  }, [known, sPoints]);
  const sp = known && choice === "spoints";
  return { sp, offer: known && (sPoints > 0 || sp), sPoints, choose: payWith.set };
}

/** the label over a balance: `label` for one balance, the switch for two */
export function PayWithLabel({ pay, label, locked, className }: { pay: Pay; label: string; locked?: boolean; className?: string }) {
  if (!pay.offer) return <span className={className}>{label}</span>;
  const key = (c: Choice, text: string, on: boolean) => (
    <button type="button" className={s.key} aria-pressed={on} disabled={locked} onClick={() => pay.choose(c)} data-testid={`pay-${c}`}>
      {text}
    </button>
  );
  return (
    <span className={s.switch} role="group" aria-label="Pay with" data-pay={pay.sp ? "spoints" : "points"}>
      {key("points", "Points", !pay.sp)}
      {key("spoints", "sPoints", pay.sp)}
    </span>
  );
}
