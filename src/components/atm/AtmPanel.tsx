"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { offerOn, SALE, saleOn } from "@/lib/shop/prices";
import { useSwap } from "@/lib/atm/useSwap";
import { useBuy, useLeftovers } from "@/lib/shop/client";
import { strayAdvert } from "@/lib/shop/settle";
import { usePriceTime } from "@/lib/shop/useOffer";
import { toast } from "@/components/Toast";
import { BuyDesk } from "./BuyDesk";
import { MonDesk } from "./MonDesk";
import { gotLine } from "./words";
import s from "./atm.module.css";

const TABS = [
  { id: "mon", label: "Get MON" },
  { id: "spoints", label: "Buy sPoints" },
] as const;
export type AtmTab = (typeof TABS)[number]["id"];

/**
 * The Dirol ATM: stablecoins to MON through Dirol's exchange, and sPoints for MON, both
 * from the visitor's own wallet. On /atm it is the page, with the server's priceTime() as `at`; in the 3D
 * tour it opens in a dialog, with `onClose`.
 */
export function AtmPanel({ onClose, start = "spoints", at }: { onClose?: () => void; start?: AtmTab; at?: number }) {
  const id = useId();
  const [tab, setTab] = useState<AtmTab>(start);
  const now = usePriceTime(at);
  const double = offerOn(now);
  // kept here, so a look at the other tab doesn't lose a swap or a purchase halfway
  const swap = useSwap();
  const buying = useBuy();
  useLeftovers((got) => (strayAdvert(got) ? toast.bad : toast.ok)("Your earlier payment arrived", gotLine(got)));

  const show = (next: AtmTab) => {
    // an error goes once it has been seen; with a payment behind it, it stays, or it would look as if nothing was paid
    if (tab === "spoints" && buying.step === "error" && !buying.tx) buying.reset();
    setTab(next);
  };
  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = tab === "mon" ? "spoints" : "mon";
    show(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <div className={s.wrap}>
      <section className={s.atm} aria-label="Dirol ATM">
        <header className={s.sign} data-card={onClose ? true : undefined}>
          <span className={s.name}>Dirol ATM</span>
          {/* one message at a time: while the double runs, the sale is only a note that its extra is in the prices */}
          {saleOn(now) && (
            <span className={s.sale} data-quiet={double || undefined} suppressHydrationWarning>
              <span className={s.saleName}>{SALE.name}: </span>+{SALE.extra}% sPoints {double ? "included" : "until New Year"}
            </span>
          )}
          {onClose && (
            <button type="button" className={`btn btn-ghost btn-sm btn-icon ${s.close}`} onClick={onClose} aria-label="Close">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </header>
        <div className={s.tabs} role="tablist" aria-label="What to do" onKeyDown={arrows}>
          {TABS.map((t) => (
            <button
              key={t.id}
              id={`${id}-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`${id}-desk`}
              tabIndex={tab === t.id ? 0 : -1}
              className={s.tab}
              onClick={() => show(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div id={`${id}-desk`} role="tabpanel" aria-labelledby={`${id}-${tab}`} className={s.desk}>
          {tab === "mon" ? <MonDesk swap={swap} onHaveMon={() => show("spoints")} /> : <BuyDesk buying={buying} at={at} onNeedMon={() => show("mon")} />}
        </div>
      </section>
    </div>
  );
}
