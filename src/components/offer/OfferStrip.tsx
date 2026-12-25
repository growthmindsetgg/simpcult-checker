"use client";

import Link from "next/link";
import { Icon } from "@/components/Icon";
import { LinkPending } from "@/components/motion/LinkPending";
import { OFFER } from "@/lib/shop/prices";
import { longTime, OFFER_ENDS, shortTime, timePlace, useTimeLeft } from "@/lib/shop/useOffer";
import s from "./strip.module.css";

/** the time left. Until the page has mounted it only keeps its place, so nothing moves when it appears */
function Left({ long = false }: { long?: boolean }) {
  const write = long ? longTime : shortTime;
  const time = useTimeLeft(write);
  return (
    <span className={s.time} data-wait={time === null || undefined} suppressHydrationWarning>
      {time ?? timePlace(write)}
    </span>
  );
}

/** the bar under the header: one link to the ATM, and a button that folds it into the pill below */
export function OfferStrip({ onClose }: { onClose: () => void }) {
  return (
    <div className={s.strip}>
      <span className={s.sheen} aria-hidden />
      <div className={s.inner}>
        <Link href="/atm" className={s.go}>
          <span className={s.wide}>
            <b>{OFFER.name}:</b> every sPoint you buy brings one real Point with it
          </span>
          <span className={s.narrow}>
            Buy sPoints, get as many <span className={s.real}>real </span>Points
          </span>
          <span className="sr-only">. Ends {OFFER_ENDS}. </span>
          <span className={s.ends} aria-hidden>
            <span className={s.long}>
              Ends in <Left long />
            </span>
            <span className={s.short}>
              <Left />
              <span className={s.word}> left</span>
            </span>
          </span>
          <span className={s.call}>Get sPoints</span>
          <LinkPending />
        </Link>
        <button type="button" className={s.close} onClick={onClose} aria-label="Hide the offer bar">
          <Icon name="close" />
        </button>
      </div>
    </div>
  );
}

/** the pill in the header, wherever the strip isn't. `data-offer` is where the focus goes when the strip closes */
export function OfferChip() {
  return (
    <div className={s.slot}>
      <Link href="/atm" className={s.chip} data-offer>
        <span className="sr-only">
          {OFFER.name}: buy sPoints, get as many real Points. Ends {OFFER_ENDS}.
        </span>
        <span className={s.full} aria-hidden>
          {OFFER.name}
        </span>
        <span className={s.tiny} aria-hidden>
          Offer
        </span>
        <span className={s.left} aria-hidden>
          <Left />
        </span>
        <LinkPending />
      </Link>
    </div>
  );
}

/** the same on the header's ATM link, at the widths that have no room for the pill */
export function OfferTag() {
  return (
    <span className={s.tag}>
      <span aria-hidden>2×</span>
      <span className="sr-only">, {OFFER.name} on now</span>
    </span>
  );
}
