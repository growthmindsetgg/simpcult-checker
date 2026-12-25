"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { sentence } from "@/lib/sentence";
import { useTopLayer } from "@/lib/useTopLayer";
import { Icon } from "./Icon";
import s from "./chrome.module.css";

/**
 * tiny dep-free toast store: cream slips, bottom-right (under the nav on touch screens and narrow
 * windows, clear of bottom sheets).
 * One polite live region for the whole stack. Timers pause while the stack is hovered or holds
 * focus, and while the tab is hidden. Errors stay at least 8 s.
 */

export type ToastTone = "info" | "ok" | "bad" | "warn";
export type ToastItem = { id: number; tone: ToastTone; title: string; body?: string; ttl: number };

/** an error is read, not glanced at: never shorter than this (0 = until dismissed) */
const MIN_ERROR_TTL = 8000;

let seq = 1;
let items: ToastItem[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function snapshot() {
  return items;
}

const empty: ToastItem[] = [];
function serverSnapshot() {
  return empty;
}

export const toast = {
  show(t: Omit<ToastItem, "id">) {
    const id = seq++;
    const ttl = t.tone === "bad" && t.ttl > 0 ? Math.max(t.ttl, MIN_ERROR_TTL) : t.ttl;
    items = [...items, { ...t, ttl, id }];
    emit();
    return id;
  },
  info(title: string, body?: string, ttl = 4200) {
    return toast.show({ tone: "info", title, body, ttl });
  },
  ok(title: string, body?: string, ttl = 4200) {
    return toast.show({ tone: "ok", title, body, ttl });
  },
  bad(title: string, body?: string, ttl = 10000) {
    return toast.show({ tone: "bad", title, body, ttl });
  },
  warn(title: string, body?: string, ttl = 5000) {
    return toast.show({ tone: "warn", title, body, ttl });
  },
  dismiss(id: number) {
    items = items.filter((i) => i.id !== id);
    emit();
  },
  clear() {
    items = [];
    emit();
  },
};

const TONE_ICON: Record<ToastTone, "check" | "warn" | "close" | "shield"> = {
  ok: "check",
  warn: "warn",
  bad: "close",
  info: "shield",
};

function subscribeHidden(cb: () => void) {
  document.addEventListener("visibilitychange", cb);
  return () => document.removeEventListener("visibilitychange", cb);
}
const PHONE = "(pointer: coarse), (max-width: 640px)";
function subscribePhone(cb: () => void) {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

export function Toaster() {
  const root = useTopLayer();
  const list = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const hidden = useSyncExternalStore(subscribeHidden, () => document.hidden, () => false);
  // phones: slips drop from the top (and leave upward), so they never sit on a sheet's bottom row
  const top = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const paused = hover || focus || hidden;
  const dy = top ? -12 : 12;

  const stack = (
    <div
      className={`toast-host ${s.toastHost}`}
      aria-live="polite"
      aria-relevant="additions text"
      aria-label="Notifications"
      role="region"
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      onFocus={() => setFocus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocus(false);
      }}
    >
      <AnimatePresence initial={false}>
        {list.map((t) => (
          <motion.div
            key={t.id}
            layout
            className="toast"
            data-tone={t.tone}
            initial={{ opacity: 0, y: dy, rotate: -1.2 }}
            animate={{ opacity: 1, y: 0, rotate: 0 }}
            exit={{ opacity: 0, y: dy * 0.8, transition: { duration: 0.16 } }}
            transition={{ duration: 0.26, ease: [0.23, 1, 0.32, 1] }}
          >
            <Countdown id={t.id} ttl={t.ttl} paused={paused} />
            <span className="toast-icon" aria-hidden>
              <Icon name={TONE_ICON[t.tone]} className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="toast-title">{sentence(t.title)}</div>
              {t.body && <div className="toast-body">{sentence(t.body)}</div>}
            </div>
            <button type="button" className={`toast-close ${s.toastClose}`} aria-label="Dismiss notification" onClick={() => toast.dismiss(t.id)}>
              <Icon name="close" className="h-3 w-3" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
  // a game showing its room full screen: the notes go inside it, or the browser wouldn't draw them
  return root && root !== document.body ? createPortal(stack, root) : stack;
}

/** the slip's own timer: counts down only while nothing holds the stack, keeps what's left between pauses */
function Countdown({ id, ttl, paused }: { id: number; ttl: number; paused: boolean }) {
  const left = useRef(ttl);
  useEffect(() => {
    if (ttl <= 0 || paused) return;
    const from = Date.now();
    const t = window.setTimeout(() => toast.dismiss(id), left.current);
    return () => {
      clearTimeout(t);
      left.current = Math.max(0, left.current - (Date.now() - from));
    };
  }, [id, ttl, paused]);
  return null;
}
