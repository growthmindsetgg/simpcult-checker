"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isGamePage } from "./music/picks";
import { listing } from "./music/station";
import { getPlayer, getServerPlayer, player, subscribe, wakeUp } from "./music/store";
import s from "./SimpMusic.module.css";

/* simp radio: the button for the site's music player. It is mounted once, in the root layout, and the
   player lives outside React (music/store.ts), so a song carries on from page to page. The panel, the
   songs and the band load only when someone asks for them, and nothing sounds before a tap: browsers
   block it anyway, and nobody wants a casino that shouts on load. */

const loadPanel = () => import("./music/MusicPanel").then((m) => m.MusicPanel);
const MusicPanel = dynamic(loadPanel, { ssr: false });

export function SimpMusic() {
  const p = useSyncExternalStore(subscribe, getPlayer, getServerPlayer);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const path = usePathname();
  const inGame = isGamePage(path);

  useEffect(wakeUp, []);

  // Spotify's and YouTube's players stay out of the games: walking into one closes theirs
  const embed = p.embed !== null;
  useEffect(() => {
    if (inGame && embed) player.enterGame();
  }, [inGame, embed]);

  const close = useCallback(() => {
    // focus goes back to the button only if it was in the panel: a tap on the game keeps its own
    if (document.activeElement?.closest("#simp-music-panel")) btn.current?.focus({ preventScroll: true });
    setOpen(false);
  }, []);

  // the live games' stage keeps its own sound button bottom left, right where this one sits; the
  // other games have their keys there when the window is very low (SimpMusic.module.css)
  const game = /^\/games\/([^/]+)/.exec(path ?? "")?.[1];
  const side = !game ? undefined : game === "slot" || game === "blackjack" ? "top" : game === "roulette" ? "edge" : "right";
  // Spotify's and YouTube's players don't tell us when they play, so the button only speaks for our own
  const on = p.status !== "off" && !embed;
  const what = p.source === "file" ? p.file : listing(p.track).title;

  return (
    <div data-simp-player>
      <button ref={btn} type="button" className={s.btn} data-simp-radio data-on={on} data-side={side} onClick={() => (open ? close() : setOpen(true))} onPointerEnter={() => void loadPanel().catch(() => {})} aria-haspopup="dialog" aria-expanded={open} aria-label={on ? `Simp Radio, playing ${what}` : "Simp Radio"}>
        <span aria-hidden className={s.heart}>♥</span>
        <span className={s.label} aria-hidden>{on ? "Playing" : "Simp Radio"}</span>
        <span aria-hidden className={s.bars}>
          <i /><i /><i />
        </span>
      </button>
      {(open || (embed && !inGame)) && <MusicPanel open={open} side={side === "right" ? side : undefined} inGame={inGame} onOpen={() => setOpen(true)} onClose={close} />}
    </div>
  );
}
