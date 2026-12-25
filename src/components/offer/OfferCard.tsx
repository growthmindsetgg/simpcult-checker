"use client";

import { OFFER } from "@/lib/shop/prices";
import { OFFER_ENDS, timeParts, useOffer } from "@/lib/shop/useOffer";
import s from "./card.module.css";

const BOXES = [
  { part: "days", one: "day", many: "days" },
  { part: "hours", one: "hour", many: "hours" },
  { part: "minutes", one: "min", many: "min" },
  { part: "seconds", one: "sec", many: "sec" },
] as const;
/** the end in two halves, so a phone can put it on two lines without cutting the date */
const [DAY, YEAR] = OFFER_ENDS.split(/ (?=\d{4})/);

/** the offer at the top of the buy desk: what you get, and how long it lasts */
export function OfferCard({ className = "" }: { className?: string }) {
  const offer = useOffer();
  const left = offer === null ? null : timeParts(offer);
  return (
    <div className={`${s.card} ${className}`}>
      <div className={s.words}>
        <h2 className={s.name}>{OFFER.name}</h2>
        <p className={s.big}>Buy sPoints, get the same number of real Points on top.</p>
        <p className={s.what}>
          Real Points, yours to play in every game.<span className={s.more}> They arrive together with your sPoints.</span>
        </p>
      </div>
      <div className={s.clock}>
        {/* a screen reader gets the end below, not a number that changes every second */}
        <div className={s.boxes} aria-hidden>
          {BOXES.map(({ part, one, many }) => (
            <span key={part}>
              <b>{left ? String(left[part]).padStart(2, "0") : "\u00a0"}</b>
              {left?.[part] === 1 ? one : many}
            </span>
          ))}
        </div>
        <p className={s.ends}>
          <span>Ends {DAY}</span> <span>{YEAR}</span>
        </p>
      </div>
    </div>
  );
}
