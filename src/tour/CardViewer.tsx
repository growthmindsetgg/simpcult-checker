"use client";
/**
 * A Monad Card held close, in the museum: the picture big enough to read, turned by a drag or the
 * button to its back, where what is true of it is written; and the way on to the next plinth's. It is
 * only looked at: these cards can't be sold or sent, and nothing here offers to.
 */
import { type PointerEvent, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { CHAIN_ID, explorerAddress } from "@/lib/config";
import { CARD_CIDS, CARD_CONTRACT, MUSEUM_CARDS, type Thing } from "./data";
import { Pic } from "./Pic";
import { tour } from "./store";
import s from "./tour.module.css";

const short = (t: string) => `${t.slice(0, 6)}…${t.slice(-4)}`;

export function CardViewer({ t }: { t: Thing }) {
  const i = MUSEUM_CARDS.findIndex((c) => c.id === t.id);
  const [turn, setTurn] = useState(0);
  const [drag, setDrag] = useState<{ x: number; by: number } | null>(null);
  const moved = useRef(false);
  const back = Math.abs(Math.round(turn / 180)) % 2 === 1;
  const go = (k: number) => tour.set({ open: { kind: "thing", id: MUSEUM_CARDS[(i + k + MUSEUM_CARDS.length) % MUSEUM_CARDS.length].id } });

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    moved.current = false;
    setDrag({ x: e.clientX, by: 0 });
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag) return;
    if (Math.abs(e.clientX - drag.x) > 8) moved.current = true;
    setDrag({ ...drag, by: (e.clientX - drag.x) * 0.9 });
  };
  const up = () => {
    if (!drag) return;
    // let go past a quarter turn and it goes over; a tap turns it too
    setTurn(turn + (moved.current ? Math.round(drag.by / 180) * 180 : 180));
    setDrag(null);
  };
  return (
    <div className={s.viewer}>
      <h2 className={s.cardName}>{t.name}</h2>
      <div className={s.viewStage} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
        <div className={s.viewCard} data-held={drag ? "true" : undefined} style={{ transform: `rotateY(${turn + (drag?.by ?? 0)}deg)` }}>
          <div className={s.viewFace} aria-hidden={back}>
            <Pic img={t.img} name={t.name} shape="card" className={s.viewPic} />
          </div>
          <div className={`${s.viewFace} ${s.viewBack}`} aria-hidden={!back}>
            <dl>
              <dt>Number</dt>
              <dd>{i + 1}, one of the first {MUSEUM_CARDS.length} here</dd>
              <dt>Chain</dt>
              <dd>Monad ({CHAIN_ID})</dd>
              <dt>Contract</dt>
              <dd>{short(CARD_CONTRACT)}</dd>
              <dt>Picture kept on IPFS</dt>
              <dd>{short(CARD_CIDS[i] ?? "")}</dd>
            </dl>
          </div>
        </div>
      </div>
      <p className={s.cardWhat}>{t.what} The picture belongs to Monad and the people on it.</p>
      <div className={s.viewRow}>
        <button type="button" className="btn btn-ghost" onClick={() => go(-1)}>
          Previous
        </button>
        <button type="button" className="btn btn-primary" aria-pressed={back} onClick={() => setTurn(turn + 180)}>
          Turn it over
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => go(1)}>
          Next
        </button>
      </div>
      <div className={s.cardLinks}>
        {t.links.map((l) => (
          <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" className="btn btn-ghost w-full">
            {l.label}
            <Icon name="external" />
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        ))}
        <a href={explorerAddress(CARD_CONTRACT)} target="_blank" rel="noopener noreferrer" className="btn btn-ghost w-full">
          See the contract
          <Icon name="external" />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </div>
    </div>
  );
}
