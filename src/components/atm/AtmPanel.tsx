"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { SALE, saleOn } from "@/lib/shop/prices";
import { useSwap } from "@/lib/atm/useSwap";
import { useLeftovers } from "@/lib/shop/client";
import { strayAdvert } from "@/lib/shop/settle";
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
 * from the visitor's own wallet. On /atm it is the page; in the 3D tour it opens in a dialog, with `onClose`.
 */
export function AtmPanel({ onClose, start = "spoints" }: { onClose?: () => void; start?: AtmTab }) {
  const id = useId();
  const [tab, setTab] = useState<AtmTab>(start);
  const [sale] = useState(() => saleOn(Date.now()));
  // kept here, so a look at the other tab doesn't lose a swap halfway
  const swap = useSwap();
  useLeftovers((got) => (strayAdvert(got) ? toast.bad : toast.ok)("Your earlier payment arrived", gotLine(got)));

  const arrows = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = tab === "mon" ? "spoints" : "mon";
    setTab(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };

  return (
    <div className={s.wrap}>
      <section className={s.atm} aria-label="Dirol ATM">
        <header className={s.sign}>
          <span className={s.name}>Dirol ATM</span>
          {sale && (
            <span className={s.sale} suppressHydrationWarning>
              {SALE.name}: +{SALE.extra}% sPoints until New Year
            </span>
          )}
          {onClose && (
            <button type="button" className={`btn btn-ghost btn-sm ${s.close}`} onClick={onClose}>
              Close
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
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div id={`${id}-desk`} role="tabpanel" aria-labelledby={`${id}-${tab}`} className={s.desk}>
          {tab === "mon" ? <MonDesk swap={swap} onHaveMon={() => setTab("spoints")} /> : <BuyDesk onNeedMon={() => setTab("mon")} />}
        </div>
      </section>
    </div>
  );
}
