"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { LINKS } from "@/lib/config";
import { WalletButton } from "./wallet/WalletButton";
import { Logo } from "./Logo";
import { inertOutside } from "./motion";
import s from "./chrome.module.css";

function subscribeScroll(cb: () => void) {
  window.addEventListener("scroll", cb, { passive: true });
  return () => window.removeEventListener("scroll", cb);
}

export const NAV_ITEMS = [
  { href: "/games", match: "/games", label: "Games", note: "Slot, roulette, 21 and the live arena" },
  { href: "/portal", match: "/portal", label: "Earn", note: "Check in, post, share alpha" },
  { href: "/portal#leaderboard", match: "#leaderboard", label: "Leaderboard", note: "This season’s top simps" },
  { href: "/tour", match: "/tour", label: "Tour", note: "Walk the casino in 3D" },
  { href: "/atm", match: "/atm", label: "ATM", note: "Swap to MON, buy sPoints" },
  { href: "/dao", match: "/dao", label: "DAO", note: "One wallet, one vote" },
  { href: "/join", match: "/join", label: "Join", note: "Verify your wallet" },
];

const isActive = (path: string, match: string) => path === match || path.startsWith(`${match}/`);

export function Nav() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const scrolled = useSyncExternalStore(subscribeScroll, () => window.scrollY > 8, () => false);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  // close the menu on navigation
  const [lastPath, setLastPath] = useState(path);
  if (path !== lastPath) {
    setLastPath(path);
    setOpen(false);
  }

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
    <header className={s.nav} data-clear={clear} data-open={open}>
      <div className={s.bar}>
        <Link href="/" className={s.brand} aria-label="Simp Machine, home">
          <Logo />
        </Link>

        <nav aria-label="Main" className={s.links}>
          {NAV_ITEMS.map((i) => (
            <Link
              key={i.href}
              href={i.href}
              className={s.link}
              aria-current={isActive(path, i.match) ? "page" : undefined}
            >
              {i.label}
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
                  aria-current={isActive(path, i.match) ? "page" : undefined}
                >
                  <span className={s.menuName}>{i.label}</span>
                  <span className={s.menuLeader} aria-hidden />
                  <span className={s.menuNote}>{i.note}</span>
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
    </header>
  );
}
