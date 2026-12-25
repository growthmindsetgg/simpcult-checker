"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LINKS } from "@/lib/config";
import { useOfferOn } from "@/lib/shop/useOffer";
import { WalletButton } from "./wallet/WalletButton";
import { Logo } from "./Logo";
import { inertOutside } from "./motion";
import { LinkPending } from "./motion/LinkPending";
import { OfferChip, OfferStrip, OfferTag } from "./offer/OfferStrip";
import { hasStrip, keepClosed } from "./offer/where";
import s from "./chrome.module.css";

function subscribeScroll(cb: () => void) {
  window.addEventListener("scroll", cb, { passive: true });
  return () => window.removeEventListener("scroll", cb);
}

export const NAV_ITEMS = [
  { href: "/games", label: "Games", note: "Slot, roulette, 21 and the live arena" },
  { href: "/portal", label: "Earn", note: "Check in, post, share alpha" },
  { href: "/portal#leaderboard", label: "Leaderboard", note: "This season’s top simps" },
  { href: "/tour", label: "Tour", note: "Walk the casino in 3D" },
  { href: "/atm", label: "ATM", note: "Swap to MON, buy sPoints" },
  { href: "/dao", label: "DAO", note: "One wallet, one vote" },
  { href: "/join", label: "Join", note: "Verify your wallet" },
];

const isActive = (path: string, match: string) => path === match || path.startsWith(`${match}/`);

/** the entry for where the visitor is: the board is a place on the Earn page, the treasury is the DAO's */
function isHere(href: string, path: string, hash: string): boolean {
  if (href.includes("#")) return href === path + hash;
  if (href === "/portal" && hash === "#leaderboard") return false;
  return isActive(path, href) || (href === "/dao" && isActive(path, "/treasury"));
}

function subscribeHash(cb: () => void) {
  window.addEventListener("hashchange", cb);
  window.addEventListener("popstate", cb);
  return () => {
    window.removeEventListener("hashchange", cb);
    window.removeEventListener("popstate", cb);
  };
}

/** a link to the page that is already open: back to its top, or to the place on it that the link
 *  names. false: another page, or that place isn’t there yet, and the link does its own work */
function moveHere(href: string): boolean {
  const [page, id] = href.split("#");
  if (window.location.pathname !== page || window.location.search) return false;
  const spot = id ? document.getElementById(id) : null;
  if (id && !spot) return false;
  window.history.replaceState(null, "", href);
  // replaceState is silent, and the lit entry follows the address
  window.dispatchEvent(new Event("hashchange"));
  const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
  // a frame later: a menu that closes with this tap hands its focus back first
  requestAnimationFrame(() => {
    if (!spot) return window.scrollTo({ top: 0, behavior });
    if (spot instanceof HTMLDetailsElement) spot.open = true;
    spot.scrollIntoView({ behavior, block: "start" });
    (spot.querySelector<HTMLElement>(":scope > summary") ?? spot).focus({ preventScroll: true });
  });
  return true;
}

/** `offer`: it ran when the server answered; `offerClosed`: this visitor has closed its strip before */
export function Nav({ offer = false, offerClosed = false }: { offer?: boolean; offerClosed?: boolean }) {
  const path = usePathname();
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash, () => "");
  const [open, setOpen] = useState(false);
  const scrolled = useSyncExternalStore(subscribeScroll, () => window.scrollY > 8, () => false);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  // the offer: a strip under the bar, or a pill in it where the page has no strip or it was closed
  const header = useRef<HTMLElement>(null);
  const live = useOfferOn(offer) && offer;
  const [closed, setClosed] = useState(offerClosed);
  const strip = live && !closed && hasStrip(path);
  const chip = live && !strip && !isActive(path, "/atm");
  const closeStrip = () => {
    keepClosed();
    setClosed(true);
    // its button is gone: the focus moves to whatever says it now
    requestAnimationFrame(() => {
      const marks = header.current?.querySelectorAll<HTMLElement>("[data-offer]") ?? [];
      [...marks].find((mark) => mark.getClientRects().length)?.focus({ preventScroll: true });
    });
  };

  // close the menu on navigation
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    setLastPath(path);
    setOpen(false);
  }

  // the menu closes with the tap, also when the page stays the same
  const follow = (href: string) => (e: { preventDefault: () => void }) => {
    setOpen(false);
    if (moveHere(href)) e.preventDefault();
  };

  // menu open: everything but the menu and its Close goes inert (focus and screen readers stay in
  // the menu), Escape closes, focus moves in and back out. No overflow lock on <html>: flipping it
  // relaid the whole page on every tap. The menu is its own full-screen scroller with
  // overscroll-behavior: contain, so a swipe on it never reaches the page (chrome.module.css).
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    // page-level floating controls (the hero's "skip intro") hide while the menu is up
    root.dataset.menu = "open";
    const btn = toggle.current;
    firstLink.current?.focus({ preventScroll: true });
    // inert after the menu's first frame: it restyles the whole page (20-60 ms on a slow phone), and
    // the tap should paint the menu first. Focus is already inside, so nothing slips through meanwhile
    let restore = () => {};
    let t = 0;
    const raf = requestAnimationFrame(() => {
      t = window.setTimeout(() => (restore = inertOutside([menu.current, btn])), 0);
    });
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    // rotated or resized past the desktop bar: the menu and its Close vanish (display: none), so it
    // must close too, or the inert page would have no way back
    const wide = window.matchMedia("(min-width: 820px)");
    const onWide = () => wide.matches && setOpen(false);
    wide.addEventListener("change", onWide);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(t);
      delete root.dataset.menu;
      restore();
      window.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
      btn?.focus({ preventScroll: true });
    };
  }, [open]);

  // clear at the very top of every page; glass once the page moves (scrollY > 8)
  const clear = !scrolled && !open;

  return (
    <header ref={header} className={s.nav} data-clear={clear} data-open={open} data-strip={strip ? (path === "/" ? "over" : "push") : undefined}>
      <div className={s.bar}>
        <Link href="/" className={s.brand} aria-label="Simp Machine, home" onNavigate={follow("/")}>
          <Logo />
          <LinkPending />
        </Link>

        {chip && <OfferChip />}

        <nav aria-label="Main" className={s.links}>
          {NAV_ITEMS.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              className={s.link}
              onNavigate={follow(i.href)}
              aria-current={isHere(i.href, path, hash) ? "page" : undefined}
              data-offer={(chip && i.href === "/atm") || undefined}
            >
              {i.label}
              {chip && i.href === "/atm" && <OfferTag />}
              <LinkPending />
            </Link>
          ))}
        </nav>

        <div className={s.end}>
          <WalletButton variant="quiet" className="btn-sm" />
        </div>

        <button
          ref={toggle}
          type="button"
          className={s.toggle}
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls="site-menu"
        >
          <span aria-hidden className={s.toggleLabel} data-state={open ? "close" : "menu"}>
            <span>Menu</span>
            <span>Close</span>
          </span>
          <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
        </button>
      </div>

      {strip && <OfferStrip onClose={closeStrip} />}

      {/* the mobile menu: a drinks card, not a drawer */}
      <div id="site-menu" ref={menu} className={s.menu} data-open={open} inert={!open}>
        <div className={s.menuCard}>
          <p className={s.menuKicker}>Menu</p>
          <ul className={s.menuList}>
            {NAV_ITEMS.map((i, n) => (
              <li key={i.href} style={{ "--i": n } as React.CSSProperties}>
                <Link
                  ref={n === 0 ? firstLink : undefined}
                  href={i.href}
                  className={s.menuItem}
                  onNavigate={follow(i.href)}
                  aria-current={isHere(i.href, path, hash) ? "page" : undefined}
                >
                  <span className={s.menuName}>{i.label}</span>
                  <span className={s.menuLeader} aria-hidden />
                  <span className={s.menuNote} data-on={(live && i.href === "/atm") || undefined}>
                    {live && i.href === "/atm" ? "Buy sPoints, get as many real Points" : i.note}
                  </span>
                  <LinkPending />
                </Link>
              </li>
            ))}
          </ul>
          <div className={s.menuWallet}>
            {/* the menu closes first, so the picker never opens over (or under) it */}
            <WalletButton className="w-full" onOpen={() => setOpen(false)} />
          </div>
          <p className={s.menuSmall}>
            <a href={LINKS.x} target="_blank" rel="noreferrer" className="link">@monadsimpcult</a>
            <a href={LINKS.opensea} target="_blank" rel="noreferrer" className="link">View the collection</a>
          </p>
        </div>
      </div>

      <span className={s.pending} aria-hidden />
    </header>
  );
}
