"use client";

import { motion, AnimatePresence, type Variants } from "motion/react";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore, type ReactNode, type MouseEvent, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { useMounted } from "@/lib/useMounted";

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
 * Portalled to <body> so no ancestor (the nav, the mobile menu's clip-path) can clip or cover it.
 * `sheet`: on touch screens the panel becomes a bottom sheet (full width, safe-area padding, solid
 * plum, no blur; it slides on transform only). Focus moves in on open, Tab stays inside, and focus
 * goes back to whatever opened it.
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
  const mounted = useMounted();
  const coarse = useCoarsePointer();
  const asSheet = sheet && coarse;
  const panel = useRef<HTMLDivElement>(null);
  // callers pass inline closures: read the latest without re-running the focus effect
  const close = useEffectEvent(() => onClose());
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    // after the portal commits: the first control, or the panel itself
    const t = window.setTimeout(() => {
      const el = panel.current;
      if (el && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus({ preventScroll: true });
    }, 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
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
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);
  if (!mounted) return null;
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
            className={
              asSheet
                ? "glass max-h-[calc(100dvh-1.5rem)] w-full overflow-y-auto overscroll-contain !rounded-b-none !rounded-t-[var(--key-radius-xl)] !border-x-0 !border-b-0 !bg-[linear-gradient(180deg,#3d2156_0%,var(--ink-2)_100%)] px-5 pt-6 pb-[calc(24px+env(safe-area-inset-bottom,0px))] outline-none"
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
            {/* a sheet's only other way out is the thin strip of room above it */}
            {asSheet && (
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
    document.body,
  );
}
