"use client";

import { motion, AnimatePresence, type Variants } from "motion/react";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore, type ReactNode, type MouseEvent, type ComponentProps, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useTopLayer } from "@/lib/useTopLayer";

export { motion, AnimatePresence };

const EASE = [0.23, 1, 0.32, 1] as const; // UI: modals, list items
const REVEAL = [0.19, 1, 0.22, 1] as const; // expo-out: scroll reveals only (--ease-reveal)

/* ── scroll reveal (used sparingly: one reveal per section at most) ── */
export function Reveal({
  children,
  delay = 0,
  y = 12,
  className,
  once = true,
  as = "div",
}: {
  children: ReactNode;
  delay?: number;
  y?: number;
  className?: string;
  once?: boolean;
  as?: "div" | "section" | "li" | "p";
}) {
  // MotionConfig at the root drops y/x under reduced-motion — no per-component gate.
  const Tag = motion[as];
  return (
    <Tag
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once, margin: "0px 0px -8% 0px" }}
      transition={{ duration: 0.8, ease: REVEAL, delay }}
    >
      {children}
    </Tag>
  );
}

/* ── stagger container + items ────────────────────────────────── */
export const stagger: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.05, delayChildren: 0.03 } },
};
export const item: Variants = {
  hidden: { opacity: 0, y: 10 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: EASE } },
};
export function Stagger({ children, className, ...rest }: { children: ReactNode; className?: string } & ComponentProps<typeof motion.div>) {
  return (
    <motion.div className={className} variants={stagger} initial="hidden" whileInView="show" viewport={{ once: true, margin: "0px 0px -10% 0px" }} {...rest}>
      {children}
    </motion.div>
  );
}
export function Item({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <motion.div className={className} variants={item}>
      {children}
    </motion.div>
  );
}

/* ── spotlight: a warm lamp follows the pointer (no tilt; tilting cards read as gimmicky) ── */
export function Spotlight({
  children,
  className = "",
  tilt: _tilt,
  ...rest
}: { children: ReactNode; className?: string; tilt?: number | false } & ComponentProps<"div">) {
  void _tilt;
  function move(e: MouseEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
  }
  return (
    <div className={`spot relative ${className}`} onMouseMove={move} {...rest}>
      {children}
    </div>
  );
}

/* ── modal: a velvet panel over a dimmed room ─────────────────── */
const COARSE = "(pointer: coarse)";
function subscribeCoarse(cb: () => void) {
  const mq = window.matchMedia(COARSE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
/** true on a touch-first screen (capability, not user agent) */
export function useCoarsePointer() {
  return useSyncExternalStore(
    subscribeCoarse,
    () => window.matchMedia(COARSE).matches,
    () => false,
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Make everything outside `keep` inert (no focus, no clicks, hidden from screen readers) and return
 * the undo. Walks down from <body> only along the branches that hold a kept element, so it works
 * whatever wrappers the layout has. The toast host always stays live so toasts are still announced,
 * and custom elements (Next's route announcer, dev overlays) are left alone. Anything already inert
 * (a closed drawer, an earlier dialog's work) is skipped, so nested dialogs undo in any order.
 */
export function inertOutside(keep: (Element | null | undefined)[]): () => void {
  const keepers = keep.filter((k): k is Element => !!k);
  const host = document.querySelector(".toast-host");
  if (host) keepers.push(host);
  const changed: HTMLElement[] = [];
  const walk = (parent: Element) => {
    for (const child of Array.from(parent.children)) {
      if (keepers.includes(child)) continue;
      if (keepers.some((k) => child.contains(k))) {
        walk(child);
        continue;
      }
      if (!(child instanceof HTMLElement) || child.inert || child.tagName.includes("-")) continue;
      if (/^(SCRIPT|STYLE|LINK|TEMPLATE|NOSCRIPT)$/.test(child.tagName)) continue;
      child.inert = true;
      changed.push(child);
    }
  };
  walk(document.body);
  return () => {
    for (const el of changed) el.inert = false;
  };
}

/** can something between the finger (or the wheel) and the end of its dialog still move that way? */
function canMove(from: EventTarget | null, panel: HTMLElement | null, dx: number, dy: number): boolean {
  if (!(from instanceof Element)) return false;
  // a dialog opened from this one counts for itself
  const end = panel?.contains(from) ? panel : from.closest('[role="dialog"]');
  const down = Math.abs(dy) >= Math.abs(dx);
  for (let el: Element | null = end && from; el; el = el === end ? null : el.parentElement) {
    const [at, room] = down ? [el.scrollTop, el.scrollHeight - el.clientHeight] : [Math.abs(el.scrollLeft), el.scrollWidth - el.clientWidth];
    if (room < 1) continue;
    const css = getComputedStyle(el);
    if (!/auto|scroll/.test(down ? css.overflowY : css.overflowX)) continue;
    // sideways either way counts: a row of tabs is short, and its direction depends on the script
    if (!down || (dy > 0 ? at < room - 1 : at > 0)) return true;
  }
  return false;
}

/**
 * While a dialog is open the page under it stays put: a wheel or a swipe that nothing in the dialog
 * can use does nothing. No overflow lock on <html>: that relays the whole page out (see Nav).
 */
function holdPage(panel: RefObject<HTMLElement | null>): () => void {
  let x = 0;
  let y = 0;
  const onWheel = (e: WheelEvent) => {
    // with Ctrl it zooms the page
    if (!e.ctrlKey && e.cancelable && !canMove(e.target, panel.current, e.deltaX, e.deltaY)) e.preventDefault();
  };
  const onStart = (e: TouchEvent) => {
    x = e.touches[0].clientX;
    y = e.touches[0].clientY;
  };
  const onMove = (e: TouchEvent) => {
    // two fingers zoom, and a slider is dragged by the same touch
    if (!e.cancelable || e.touches.length > 1 || (e.target instanceof Element && e.target.matches('input[type="range"]'))) return;
    if (!canMove(e.target, panel.current, x - e.touches[0].clientX, y - e.touches[0].clientY)) e.preventDefault();
  };
  document.addEventListener("wheel", onWheel, { passive: false });
  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchmove", onMove, { passive: false });
  return () => {
    document.removeEventListener("wheel", onWheel);
    document.removeEventListener("touchstart", onStart);
    document.removeEventListener("touchmove", onMove);
  };
}

/**
 * The dialog contract, for any panel: focus moves in on open (the first control, or the panel),
 * Tab stays inside, Escape closes, the rest of the page goes inert, and focus goes back to whatever
 * opened it. The page behind doesn't scroll. `onClose` may be an inline closure: the listeners never
 * re-subscribe because of it.
 */
export function useDialog(
  open: boolean,
  panel: RefObject<HTMLElement | null>,
  onClose: () => void,
  /** a sibling that must stay clickable, e.g. a scrim that closes on tap */
  scrim?: RefObject<HTMLElement | null>,
) {
  const close = useEffectEvent(() => onClose());
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    // no panel yet (first paint before mount): never inert the page around nothing
    const restore = panel.current ? inertOutside([panel.current, scrim?.current]) : () => {};
    const release = holdPage(panel);
    // after the portal commits: the first control, or the panel itself
    const t = window.setTimeout(() => {
      const el = panel.current;
      if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus({ preventScroll: true });
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // the dialog's alone: page-level Escape handlers on window (the intro's skip, the menu)
        // never see this press, whatever order they subscribed in
        e.stopPropagation();
        close();
        return;
      }
      if (e.key !== "Tab" || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      // the focused control unmounted (the picker swapped steps): pull focus back inside
      if (!panel.current.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    // capture on document: runs before any bubbling listener on window
    document.addEventListener("keydown", onKey, true);
    return () => {
      clearTimeout(t);
      restore();
      release();
      document.removeEventListener("keydown", onKey, true);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, panel, scrim]);
}

/**
 * Portalled to <body> so no ancestor (the nav, the mobile menu's clip-path) can clip or cover it.
 * `sheet`: on touch screens the panel becomes a bottom sheet (full width, safe-area padding, solid
 * plum, no blur; it slides on transform only), and it always has a visible close button. Focus,
 * Escape and inertness: useDialog. `contain` keeps its layout and paint from touching the page.
 */
export function ModalShell({
  open,
  onClose,
  children,
  className = "max-w-md",
  sheet = false,
  label,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  sheet?: boolean;
  /** the dialog's accessible name */
  label?: string;
}) {
  const root = useTopLayer();
  const coarse = useCoarsePointer();
  const asSheet = sheet && coarse;
  const panel = useRef<HTMLDivElement>(null);
  useDialog(open, panel, onClose);
  if (!root) return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className={`fixed inset-0 z-50 grid overscroll-contain bg-[rgba(14,9,28,0.72)] ${asSheet ? "items-end p-0 pt-6" : "place-items-center p-4"}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.15 } }}
          transition={{ duration: 0.2 }}
          onClick={onClose}
        >
          <motion.div
            ref={panel}
            tabIndex={-1}
            style={{ contain: "layout paint" }}
            className={
              asSheet
                ? "glass max-h-[calc(100dvh-1.5rem)] w-full overflow-y-auto overscroll-contain !rounded-b-none !rounded-t-[var(--key-radius-xl)] !border-x-0 !border-b-0 !bg-[linear-gradient(180deg,#4a1f9e_0%,var(--ink-2)_100%)] px-5 pt-6 pb-[calc(24px+env(safe-area-inset-bottom,0px))] outline-none"
                : `glass max-h-[calc(100dvh-2rem)] w-full overflow-y-auto !rounded-[var(--key-radius-xl)] p-6 outline-none md:p-7 ${className}`
            }
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onClick={(e) => e.stopPropagation()}
            initial={asSheet ? { y: "100%" } : { opacity: 0, y: 10, scale: 0.97 }}
            animate={asSheet ? { y: 0 } : { opacity: 1, y: 0, scale: 1 }}
            exit={asSheet ? { y: "100%", transition: { duration: 0.2, ease: EASE } } : { opacity: 0, y: 6, scale: 0.98, transition: { duration: 0.15 } }}
            transition={asSheet ? { duration: 0.32, ease: [0.32, 0.72, 0, 1] } : { duration: 0.26, ease: EASE }}
          >
            {/* a visible way out on every screen: on a phone the room above a sheet is a thin strip */}
            {sheet && (
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-icon !absolute right-4 top-4 z-10"
                onClick={onClose}
                aria-label="Close"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    root,
  );
}
