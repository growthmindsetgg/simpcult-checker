"use client";
/** What a click in the room (or in the list) opens: a card, the big screen's text, or the ATM. */
import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/Icon";
import { ModalShell } from "@/components/motion";
import { CardViewer } from "./CardViewer";
import { FOUNDERS, PLACES, THINGS, type Thing } from "./data";
import type { Feed } from "./feed";
import { Pic } from "./Pic";
import { Reward } from "./Reward";
import { ScreenText } from "./ScreenText";
import { type Open, tour, useTour } from "./store";
import s from "./tour.module.css";

const AtmPanel = dynamic(() => import("@/components/atm/AtmPanel").then((m) => m.AtmPanel), {
  ssr: false,
  loading: () => <p className={s.atmWait}>Starting the ATM</p>,
});

const close = () => tour.set({ open: null, hover: null });

export function Cards({ feed }: { feed: Feed }) {
  const open = useTour((t) => t.open);
  // what was open stays drawn while the dialog fades away
  const [shown, setShown] = useState<Open | null>(open);
  if (open && open !== shown) setShown(open);
  const atm = shown?.kind === "atm";
  const thing = shown?.kind === "thing" ? THINGS.get(shown.id) : undefined;
  const place = shown?.kind === "place" ? PLACES.find((p) => p.id === shown.id) : undefined;
  return (
    <>
      <ModalShell open={!!open && !atm} onClose={close} sheet className="max-w-md" label={thing?.name ?? place?.name ?? (shown?.kind === "leave" ? "Leave the casino?" : "The big screen")}>
        {thing && (thing.id.startsWith("card-") ? <CardViewer key={thing.id} t={thing} /> : <ThingCard key={thing.id} t={thing} />)}
        {place && (
          <div className={s.card}>
            <h2 className={s.cardName}>{place.name}</h2>
            <p className={s.cardWhat}>{place.what}</p>
            <div className={s.cardLinks}>
              <Link href={place.href} className="btn btn-primary w-full">
                {place.cta}
              </Link>
            </div>
          </div>
        )}
        {shown?.kind === "leave" && (
          <div className={s.card}>
            <h2 className={s.cardName}>Leave the casino?</h2>
            <div className={s.cardLinks}>
              <Link href="/" className="btn btn-primary w-full" onClick={close}>
                Leave
              </Link>
              <button type="button" className="btn btn-ghost w-full" onClick={close}>
                Stay
              </button>
            </div>
          </div>
        )}
        {shown?.kind === "screen" && (
          <div className={s.card}>
            <h2 className={s.cardName}>The big screen</h2>
            <ScreenText feed={feed} />
          </div>
        )}
      </ModalShell>
      <ModalShell open={!!open && open.kind === "atm"} onClose={close} className={s.atmShell} label="Dirol ATM">
        {atm && <AtmPanel onClose={close} />}
      </ModalShell>
    </>
  );
}

function ThingCard({ t }: { t: Thing }) {
  const founder = FOUNDERS.find((f) => f.id === t.id);
  const shape = founder ? "round" : "square";
  // our own token 7, not a picture of the collection as a whole
  const pictured = t.img;
  return (
    <div className={s.card} data-pic={pictured ? shape : undefined}>
      {pictured && <Pic img={t.img} name={t.name} shape={shape} className={s.cardPic} />}
      <div className={s.cardText}>
        <h2 className={s.cardName}>{t.name}</h2>
        <p className={s.cardWhat}>{t.what}</p>
      </div>
      <div className={s.cardLinks}>
        {t.links.map((l, i) => (
          <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" className={`btn ${i ? "btn-ghost" : "btn-primary"} w-full`}>
            {l.label}
            <Icon name="external" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ))}
      </div>
      {t.reward && <Reward offer={t.reward} account={founder ? t.name : t.id === "categorylabs" ? "@category_xyz" : `@${t.id}`} />}
    </div>
  );
}
