"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { embedSrc, linkName, pageUrl, parseLink, sameLink, type Link } from "./links";
import { ALL_TIME, BUZZING, CHART, CHART_WEEK, type Pick } from "./picks";
import { STATION, listing } from "./station";
import { getPlayer, getServerPlayer, player, subscribe, warmUp, type Player } from "./store";
import s from "./MusicPanel.module.css";

const TABS = [
  ["house", "House radio"],
  ["buzzing", "Buzzing now"],
  ["alltime", "All-time"],
  ["yours", "Your song"],
] as const;
type Tab = (typeof TABS)[number][0];

const firstTab = (p: Player): Tab => (p.source === "file" || (p.embed && p.last?.kind === "link" && sameLink(p.last.link, p.embed.link)) ? "yours" : "house");

/**
 * The music player. Open, it is a small panel; closed, it's gone, unless a Spotify or YouTube player
 * is on: that one stays in plain view in a dock (their rules, and ours: nothing plays unseen). Panel
 * and dock are one element with one iframe, restyled, because an iframe that moves in the page starts over.
 */
export function MusicPanel({ open, side, inGame, onOpen, onClose }: { open: boolean; side?: "right"; inGame: boolean; onOpen: () => void; onClose: () => void }) {
  const p = useSyncExternalStore(subscribe, getPlayer, getServerPlayer);
  const [tab, setTab] = useState<Tab>(() => firstTab(p));
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const main = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    // the band is on its way before anyone presses play
    void warmUp().catch(() => {});
    main.current?.focus({ preventScroll: true });
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    // a tap anywhere else means they're back to the page (or the game)
    const out = (e: PointerEvent) => {
      if (e.target instanceof Element && !e.target.closest("[data-simp-player]")) onClose();
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", out);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", out);
    };
  }, [open, onClose]);

  if (!open && !p.embed) return null;

  const tabKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = TABS.findIndex(([t]) => t === tab);
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -9;
    if (to === -9) return;
    e.preventDefault();
    const next = TABS[(to + TABS.length) % TABS.length][0];
    setTab(next);
    box.current?.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
  };

  const link = p.embed?.link;
  const service = link?.service === "youtube" ? "YouTube" : "Spotify";

  return (
    <section ref={box} className={s.box} data-view={open ? "panel" : "dock"} data-side={side} role={open ? "dialog" : "region"} aria-label={open ? "Music" : `${service} player`} id="simp-music-panel">
      <header className={s.head}>
        <h2 className={s.title}>{open ? "Simp Radio" : p.embed?.name || service}</h2>
        {open ? (
          <button type="button" className={s.icon} onClick={onClose} aria-label="Close the music panel">
            <Icon d="M6 6l12 12M18 6L6 18" line />
          </button>
        ) : (
          <>
            <button type="button" className={s.small} onClick={onOpen}>
              Open
            </button>
            <button type="button" className={s.icon} onClick={player.closeEmbed} aria-label={`Stop and close the ${service} player`}>
              <Icon d="M6 6l12 12M18 6L6 18" line />
            </button>
          </>
        )}
      </header>

      <div className={s.now}>
        {p.embed && link ? (
          <>
            <div className={s.frame} data-kind={link.service === "youtube" ? "video" : link.type === "track" || link.type === "episode" ? "song" : "list"}>
              <iframe
                key={embedSrc(link)}
                src={embedSrc(link)}
                title={`${service} player: ${p.embed.name || linkName(link)}`}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write"
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </div>
            {open && (
              <div className={s.under}>
                <p className={s.hint}>
                  {service === "Spotify" ? "Press play in the player. Spotify plays short previews unless you're signed in to Spotify." : "Some videos can't play on other sites. If this one won't, open it on YouTube."}
                </p>
                <div className={s.row}>
                  <button type="button" className={s.small} onClick={player.closeEmbed}>
                    Stop and close
                  </button>
                  <a className={s.small} href={pageUrl(link)} target="_blank" rel="noopener noreferrer">
                    Open in {service}
                  </a>
                </div>
              </div>
            )}
          </>
        ) : (
          <Deck p={p} main={main} />
        )}
        {open && p.trouble && (
          <p className={s.trouble} role="alert">
            {p.trouble}
          </p>
        )}
      </div>

      {open && (
        <div className={s.more}>
          <div className={s.tabs} role="tablist" aria-label="Where the music comes from" onKeyDown={tabKeys}>
            {TABS.map(([t, label]) => (
              <button key={t} type="button" role="tab" data-tab={t} id={`${id}-${t}`} aria-selected={tab === t} aria-controls={`${id}-body`} tabIndex={tab === t ? 0 : -1} className={s.tab} onClick={() => setTab(t)}>
                {label}
              </button>
            ))}
          </div>
          <div className={s.body} role="tabpanel" id={`${id}-body`} aria-labelledby={`${id}-${tab}`} tabIndex={-1}>
            {tab === "house" && <House p={p} />}
            {tab === "buzzing" && (
              <Picks list={BUZZING} inGame={inGame} on={link}>
                From the {CHART}, week of {CHART_WEEK}.
              </Picks>
            )}
            {tab === "alltime" && (
              <Picks list={ALL_TIME} inGame={inGame} on={link}>
                Our own picks for a casino floor.
              </Picks>
            )}
            {tab === "yours" && <Yours p={p} inGame={inGame} />}
          </div>
        </div>
      )}
    </section>
  );
}

// ── house radio and the visitor's file ──────────────────────────────────────

function Deck({ p, main }: { p: Player; main: React.RefObject<HTMLButtonElement | null> }) {
  const on = p.status !== "off";
  const file = p.source === "file" && p.file;
  const song = listing(p.track);
  return (
    <>
      <div className={s.song}>
        <p className={s.name}>{file || song.title}</p>
        <p className={s.mood} aria-live="polite">
          {p.status === "tuning" ? "Tuning in" : file ? "Your file, on a loop" : song.mood}
        </p>
      </div>
      <div className={s.keys}>
        {!file && (
          <button type="button" className={s.icon} aria-pressed={p.shuffle} aria-label="Shuffle" onClick={() => player.shuffle(!p.shuffle)}>
            <Icon d="M3 7h3.5l9 10H21M3 17h3.5l2.6-2.9M13 9.6L15.5 7H21M18.5 4.5L21 7l-2.5 2.5M18.5 14.5L21 17l-2.5 2.5" line />
          </button>
        )}
        {!file && (
          <button type="button" className={s.icon} aria-label="Previous song" onClick={player.prev}>
            <Icon d="M6 5h2.2v14H6zM19 5.2v13.6L9 12z" />
          </button>
        )}
        <button ref={main} type="button" className={s.play} aria-label={on ? "Pause" : "Play"} onClick={player.toggle}>
          {on ? <Icon d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" /> : <Icon d="M8 4.8v14.4L20 12z" />}
        </button>
        {!file && (
          <button type="button" className={s.icon} aria-label="Next song" onClick={player.next}>
            <Icon d="M15.8 5H18v14h-2.2zM5 5.2v13.6L15 12z" />
          </button>
        )}
      </div>
      <label className={s.volume}>
        <Icon d="M4 9.5v5h3.2L12 18.5v-13L7.2 9.5zM15 9a4.2 4.2 0 010 6M17.5 6.5a7.8 7.8 0 010 11" line />
        <span className="sr-only">Music volume</span>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(p.volume * 100)}
          style={{ "--v": `${Math.round(p.volume * 100)}%` } as React.CSSProperties}
          onChange={(e) => player.volume(Number(e.target.value) / 100)}
        />
      </label>
    </>
  );
}

function House({ p }: { p: Player }) {
  return (
    <>
      <ul className={s.list}>
        {STATION.map((t) => {
          const on = p.source === "house" && p.status !== "off" && p.track === t.id;
          return (
            <li key={t.id}>
              <button type="button" className={s.item} aria-current={on || undefined} onClick={() => player.pick(t.id)}>
                <span className={s.itemName}>{t.title}</span>
                <span className={s.itemBy}>{t.mood}</span>
                {on && <Bars />}
              </button>
            </li>
          );
        })}
      </ul>
      <p className={s.note}>Our own songs, made in your browser. They turn down by themselves when a game makes a sound.</p>
    </>
  );
}

// ── the two lists ───────────────────────────────────────────────────────────

const IN_GAME = "Spotify and YouTube keep their players out of games, so these open on their own site here. House radio and your own files play in every game.";

function Picks({ list, inGame, on, children }: { list: readonly Pick[]; inGame: boolean; on?: Link; children: ReactNode }) {
  return (
    <>
      <p className={s.note}>
        {children} {inGame ? IN_GAME : "Spotify plays short previews unless you're signed in to Spotify."}
      </p>
      <ol className={s.list}>
        {list.map((t) => {
          const link: Link = { service: "spotify", type: "track", id: t.id };
          const name = `${t.title}, ${t.artist}`;
          const inside = (
            <>
              <span className={s.itemName}>
                {t.title}
                {t.explicit && <span className={s.tag}>Explicit</span>}
              </span>
              <span className={s.itemBy}>{t.artist}</span>
            </>
          );
          return (
            <li key={t.id}>
              {inGame ? (
                <a className={s.item} href={pageUrl(link)} target="_blank" rel="noopener noreferrer">
                  {inside}
                  <span className="sr-only"> (opens Spotify in a new tab)</span>
                </a>
              ) : (
                <button type="button" className={s.item} aria-current={sameLink(on ?? null, link) || undefined} onClick={() => player.embed(link, name)}>
                  {inside}
                </button>
              )}
            </li>
          );
        })}
      </ol>
      {!inGame && <p className={s.note}>Picking a song opens Spotify&apos;s own player, which sets its own cookies.</p>}
    </>
  );
}

// ── the visitor's own ───────────────────────────────────────────────────────

function Yours({ p, inGame }: { p: Player; inGame: boolean }) {
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState<string | null>(null);
  /** in a game a link can't play here: offer the way out instead */
  const [away, setAway] = useState<Link | null>(null);
  const id = useId();

  const go = (link: Link, name: string) => {
    if (inGame) return setAway(link);
    player.embed(link, name, true);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const link = parseLink(text);
    setAway(null);
    setWrong(link ? null : "That isn't a Spotify or YouTube song link. Copy the link from the song's Share button.");
    if (!link) return;
    go(link, linkName(link));
    if (!inGame) setText("");
  };
  const file = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    // the same file can be chosen twice in a row
    e.target.value = "";
    if (f) void player.file(f);
  };
  const last = p.last;
  const site = away?.service === "youtube" ? "YouTube" : "Spotify";

  return (
    <>
      <form className={s.form} onSubmit={submit}>
        <label htmlFor={`${id}-link`} className={s.label}>
          Paste a Spotify or YouTube link
        </label>
        <div className={s.field}>
          <input id={`${id}-link`} className={s.input} type="text" inputMode="url" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={600} placeholder="https://" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={wrong ? true : undefined} aria-describedby={wrong ? `${id}-wrong` : undefined} />
          <button type="submit" className={s.small}>
            Play
          </button>
        </div>
        {wrong && (
          <p id={`${id}-wrong`} className={s.trouble} role="alert">
            {wrong}
          </p>
        )}
        {away && (
          <p className={s.note} role="status">
            {site} keeps its player out of games.{" "}
            <a href={pageUrl(away)} target="_blank" rel="noopener noreferrer">
              Open it on {site}
            </a>{" "}
            instead, or play a file here.
          </p>
        )}
      </form>
      <div className={s.form}>
        <p className={s.label} id={`${id}-file`}>
          Or play a file from this device
        </p>
        <label className={s.pickFile}>
          <input type="file" accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus,.flac" onChange={file} aria-describedby={`${id}-note`} />
          Choose a file
        </label>
        <p className={s.note} id={`${id}-note`}>
          It plays on a loop in this browser. It is never uploaded.
        </p>
      </div>
      {last && (
        <div className={s.form}>
          <p className={s.label}>Your last song</p>
          {last.kind === "link" ? (
            <button type="button" className={s.item} onClick={() => go(last.link, last.name)}>
              <span className={s.itemName}>{last.name || linkName(last.link)}</span>
              <span className={s.itemBy}>Play it again</span>
            </button>
          ) : p.file === last.name ? (
            <button type="button" className={s.item} aria-current={(p.source === "file" && p.status !== "off") || undefined} onClick={player.replay}>
              <span className={s.itemName}>{last.name}</span>
              <span className={s.itemBy}>{p.source === "file" && p.status !== "off" ? "Playing" : "Play it again"}</span>
            </button>
          ) : (
            <p className={s.note}>{last.name}. Choose the file again to play it: we never keep a copy.</p>
          )}
        </div>
      )}
    </>
  );
}

// ── small parts ─────────────────────────────────────────────────────────────

function Icon({ d, line }: { d: string; line?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden focusable="false" fill={line ? "none" : "currentColor"} stroke={line ? "currentColor" : "none"} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}

const Bars = () => (
  <span aria-hidden className={s.bars}>
    <i />
    <i />
    <i />
  </span>
);
