"use client";
/**
 * The casino's directory: every link and action of the 3D rooms as a plain page, made from the same
 * lists (data.ts). It is the whole page where the rooms can't be shown.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { MonadMark } from "@/components/brand/MonadMark";
import { Icon } from "@/components/Icon";
import { canRun3D, set3D, useReducedMotion, useTier } from "@/casino/quality";
import { ECOSYSTEM, FOLLOW_US, FOUNDERS, GALLERY, MUSEUM_CARDS, OFFICES, type OutLink, PLACES, SHOW_CARD_PICTURES, type Thing } from "./data";
import type { Feed } from "./feed";
import { officeLine } from "./hours";
import { Pic } from "./Pic";
import type { StopId } from "./plan";
import { ScreenText } from "./ScreenText";
import { goTo, tour } from "./store";
import s from "./tour.module.css";
import type { Hours } from "./useHours";

const whole = new Intl.NumberFormat("en-US");

function Out({ l, name, children }: { l: OutLink; name: string; children?: ReactNode }) {
  return (
    <a href={l.url} target="_blank" rel="noopener noreferrer" aria-label={`${name}: ${l.label.toLowerCase().replace(" x", " X").replace("opensea", "OpenSea").replace("monad cards", "Monad Cards")} (new tab)`}>
      {children ?? l.label.replace(/^Open (on )?/, "").replace(/^site$/, "Site")}
    </a>
  );
}

function Room({ id, title, text, stop, flat, children }: { id?: string; title: string; text: string; stop: StopId; flat: boolean; children?: ReactNode }) {
  const still = useReducedMotion();
  const show = () => {
    goTo(stop);
    window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
  };
  return (
    <section id={id} data-stop={stop} className={s.room} aria-label={title}>
      <header>
        <h3>{title}</h3>
        <p>{text}</p>
        {!flat && (
          <button type="button" className={s.show} onClick={show}>
            Show me<span className="sr-only"> {title} in the room</span>
          </button>
        )}
      </header>
      <div className={s.roomBody}>{children}</div>
    </section>
  );
}

/** a line of the directory with its links, and the card with the points when there is one */
function Line({ t, mark }: { t: Thing; mark?: ReactNode }) {
  return (
    <li className={s.line}>
      {mark}
      <span className={s.lineText}>
        <b>{t.name}</b>
        <small>{t.what}</small>
      </span>
      <span className={s.lineLinks}>
        {t.links.map((l) => (
          <Out key={l.url} l={l} name={t.name} />
        ))}
        {t.reward && (
          <button type="button" onClick={() => tour.set({ open: { kind: "thing", id: t.id } })} aria-label={`${whole.format(t.reward.points)} SIMP Points for following ${t.name}`}>
            +{whole.format(t.reward.points)} points
          </button>
        )}
      </span>
    </li>
  );
}

/** why there is only the list, and the way back to the rooms where the device can show them */
function RoomsOff() {
  const tier = useTier();
  if (!tier) return null;
  if (!canRun3D() || tier.reason === "forced") return <p>This device can’t show the 3D rooms.</p>;
  return (
    <>
      <p>{tier.reason === "pref-off" ? "3D is switched off here." : "This device draws 3D slowly, so the rooms are off."}</p>
      <button type="button" className={`btn btn-ghost btn-sm ${s.toggle}`} onClick={() => set3D(true)}>
        Turn the 3D rooms on
      </button>
    </>
  );
}

export function Everything({ feed, hours, flat, lost }: { feed: Feed; hours: Hours | null; flat: boolean; lost: boolean }) {
  const H = flat ? "h1" : "h2";
  return (
    <section id="everything" className={s.all} data-flat={flat} aria-labelledby="everything-title">
      <div className="shell">
        <header className={s.allHead}>
          <H id="everything-title">{flat ? "The casino, on one page" : "Everything in here"}</H>
          <p>{flat ? "Every link and button of the 3D casino, as a plain list." : "The same links and buttons as in the rooms above, as a plain list."}</p>
          {lost && <p>The 3D rooms stopped on this device. Reload the page to try them again.</p>}
          {flat && !lost && <RoomsOff />}
        </header>

        <Room title="The front window" text="From high in our tower: the offices across the way." stop="window" flat={flat}>
          <ul className={s.lines}>
            {OFFICES.map((t) => (
              <Line key={t.id} t={t} mark={t.id === "monad" ? <MonadMark className={s.monadMark} /> : <span className={s.noMark} aria-hidden />} />
            ))}
          </ul>
        </Room>

        <Room title="The games" text="All of them run on points, never on money." stop="tables" flat={flat}>
          <ul className={s.doors}>
            {PLACES.map((p) => (
              <li key={p.id}>
                <Link href={p.href}>
                  <b>{p.name}</b>
                  <small>{p.what}</small>
                </Link>
              </li>
            ))}
          </ul>
        </Room>

        <Room title="The Dirol ATM" text="Swap USDC or AUSD to MON right here, or buy sPoints." stop="atm" flat={flat}>
          <div className={s.actions}>
            <button type="button" className="btn btn-primary" onClick={() => tour.set({ open: { kind: "atm" } })}>
              Open the ATM
            </button>
          </div>
        </Room>

        <Room title="The big screen" text="This site’s newest build, today on Monad, and who leads on points." stop="screen" flat={flat}>
          <ScreenText feed={feed} />
        </Room>

        <Room title="The crew" text="Four people run Simp Cult. They walk around the floor and the office." stop="floor" flat={flat}>
          <ul className={s.lines}>
            {FOUNDERS.map((t) => (
              <Line key={t.id} t={t} mark={<Pic img={t.img} name={t.name} shape="round" className={s.face} />} />
            ))}
          </ul>
        </Room>

        <Room title="The office" text={hours ? officeLine(hours.mode, hours.at) : "They keep your hours."} stop="office" flat={flat}>
          <p className={s.plain}>
            Six desks behind glass, where the site gets built. The gate says “Only simps officers are allowed”. <Out l={FOLLOW_US} name="Simp Cult">Simp Cult on X</Out> has the news from there.
          </p>
        </Room>

        <Room id="apps" title="Built on Monad" text="The names on the board, from Monad's own app list. A name here is not advice to use it." stop="board" flat={flat}>
          <ul className={s.apps}>
            {ECOSYSTEM.map((t) => (
              <li key={t.id}>
                <Pic img={t.img} name={t.name} className={s.appLogo} />
                <span className={s.lineText}>
                  <b>{t.name}</b>
                  <small>{t.what}</small>
                </span>
                <span className={s.lineLinks}>
                  {t.links.map((l) => (
                    <Out key={l.url} l={l} name={t.name} />
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </Room>

        <Room id="nfts" title="The NFT wall" text="Collections that live on Monad. The pictures belong to their makers." stop="gallery" flat={flat}>
          <ul className={s.frames}>
            {GALLERY.map((t) => (
              <li key={t.id}>
                <Out l={t.links[0]} name={t.name}>
                  <Pic img={t.img} name={t.name} />
                  <b>{t.name}</b>
                </Out>
              </li>
            ))}
          </ul>
        </Room>

        <Room
          id="museum"
          title="Monad Museum"
          text={`The first eight Monad Cards on the chain, thank-you cards that can't be sold or sent.${SHOW_CARD_PICTURES ? " The pictures belong to Monad and the people on them." : ""}`}
          stop="museum"
          flat={flat}
        >
          <ul className={`${s.frames} ${s.cardsRow}`}>
            {MUSEUM_CARDS.map((t) => (
              <li key={t.id}>
                <Out l={t.links[0]} name={t.name}>
                  <Pic img={t.img} name={t.name} shape="card" />
                  <b>{t.name}</b>
                </Out>
              </li>
            ))}
          </ul>
        </Room>

        <p className={s.leave}>
          <Link href="/" className="link tap">
            <Icon name="back" className="mr-2 inline h-4 w-4" />
            Leave the casino
          </Link>
        </p>
      </div>
    </section>
  );
}
