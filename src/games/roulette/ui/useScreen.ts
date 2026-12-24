"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * Full screen for the table, the same way the arena does it (games/arena/ui/LiveArena.tsx).
 * "full" is the browser's own (the Fullscreen API). "theatre" is the stand-in where the API can't
 * take an element full screen (Safari on iPhone): a fixed layer over the whole page. Escape or the
 * same key leaves either one. Only the room's box changes: the game's state, the chips and a
 * running spin live above and beside it, so nothing remounts.
 */
export type ScreenMode = "off" | "full" | "theatre";

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => Promise<void> | void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const heldBy = () => {
  const d = document as FsDoc;
  return d.fullscreenElement ?? d.webkitFullscreenElement ?? null;
};
const leaveNative = () => {
  const d = document as FsDoc;
  void Promise.resolve((d.exitFullscreen ?? d.webkitExitFullscreen)?.call(d)).catch(() => {});
};

/**
 * position: fixed is only fixed to the screen if no ancestor has a transform, a filter or a transform
 * animation (the page template's fade-in keeps one, filled). The theatre parks those while it's on;
 * the returned function puts them back, bar the fade-in: it has run, and would replay on the way out.
 */
function parkAncestors(from: HTMLElement | null): () => void {
  const parked: { el: HTMLElement; css: string }[] = [];
  for (let el = from?.parentElement ?? null; el && el !== document.body; el = el.parentElement) {
    const cs = getComputedStyle(el);
    if (cs.transform !== "none" || cs.animationName !== "none" || cs.filter !== "none" || cs.willChange.includes("transform") || (cs.backdropFilter && cs.backdropFilter !== "none")) {
      parked.push({ el, css: el.style.cssText });
      el.style.animation = "none";
      el.style.transform = "none";
      el.style.filter = "none";
      el.style.willChange = "auto";
      el.style.backdropFilter = "none";
    }
  }
  return () => {
    for (const p of parked) {
      p.el.style.cssText = p.css;
      p.el.style.animation = "none";
    }
  };
}

/**
 * Under the theatre the site's own bar and footer are still in the page, only covered: out of the Tab
 * order with them. Notes, drawers and pop-ups hang from the body in boxes of their own and stay live.
 */
function hushSite(from: HTMLElement | null): () => void {
  const hushed: HTMLElement[] = [];
  for (let el = from; el && el !== document.body; el = el.parentElement) {
    for (const s of el.parentElement?.children ?? []) {
      if (s === el || !(s instanceof HTMLElement) || s.inert || !s.matches("nav, header, footer")) continue;
      s.inert = true;
      hushed.push(s);
    }
  }
  return () => {
    for (const s of hushed) s.inert = false;
  };
}

/** how long a full-screen request may go unanswered before the theatre stands in (ms) */
const PATIENCE_MS = 1200;

export function useScreen(host: RefObject<HTMLElement | null>): { mode: ScreenMode; toggle: () => void } {
  const [full, setFull] = useState(false);
  const [theatre, setTheatre] = useState(false);
  /** where the page stood when full screen was asked for: browsers don't give it back on their own */
  const from = useRef<number | null>(null);

  // the browser is the one that knows: its own Escape, F11 or a swipe leaves without telling the key
  useEffect(() => {
    let timer = 0;
    const sync = () => {
      const on = !!host.current && heldBy() === host.current;
      setFull(on);
      // a slow grant landing after the theatre took over: the real thing wins
      if (on) setTheatre(false);
      const y = from.current;
      if (!on && y !== null) {
        from.current = null;
        // once the page is laid out again, and once more after a phone's bars have slid back in
        const back = () => window.scrollTo({ top: y, behavior: "instant" });
        requestAnimationFrame(() => requestAnimationFrame(back));
        timer = window.setTimeout(back, 320);
      }
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
      clearTimeout(timer);
    };
  }, [host]);

  // leaving the page (a link, the back key) while the browser still holds the room full screen
  useEffect(() => {
    const el = host.current;
    return () => {
      if (el && heldBy() === el) leaveNative();
    };
  }, [host]);

  // theatre: the page under it holds still, the site's bar and radio step aside (html[data-theatre]),
  // Escape leaves. A drawer or the bets panel stops its own Escape before it gets here.
  useEffect(() => {
    if (!theatre) return;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    const y = window.scrollY;
    root.style.overflow = "hidden";
    root.dataset.theatre = "on";
    const unpark = parkAncestors(host.current);
    const unhush = hushSite(host.current);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && setTheatre(false);
    window.addEventListener("keydown", onKey);
    return () => {
      unpark();
      unhush();
      root.style.overflow = overflow;
      delete root.dataset.theatre;
      window.removeEventListener("keydown", onKey);
      window.scrollTo({ top: y, behavior: "instant" });
    };
  }, [theatre, host]);

  const toggle = () => {
    if (theatre) return setTheatre(false);
    if (full) return leaveNative();
    const d = document as FsDoc;
    const el = host.current as FsEl | null;
    if (!el) return;
    const can = d.fullscreenEnabled || d.webkitFullscreenEnabled;
    const req = el.requestFullscreen ? () => el.requestFullscreen({ navigationUI: "hide" }) : el.webkitRequestFullscreen ? () => el.webkitRequestFullscreen!() : null;
    if (!can || !req) return setTheatre(true);
    // called in the tap itself (Safari wants the gesture); refused (a browser setting, an iframe
    // without allowfullscreen) or left hanging (some web views never answer): the theatre instead
    let answered = false;
    from.current = window.scrollY;
    const standIn = () => {
      answered = true;
      from.current = null; // the theatre keeps the page's place itself
      setTheatre(true);
    };
    try {
      void Promise.resolve(req()).then(() => {
        answered = true;
      }, standIn);
    } catch {
      return standIn();
    }
    window.setTimeout(() => {
      if (!answered && !heldBy()) standIn();
    }, PATIENCE_MS);
  };

  return { mode: full ? "full" : theatre ? "theatre" : "off", toggle };
}
