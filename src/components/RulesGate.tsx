"use client";
/**
 * The rules and guidelines popup every game shows before the first bet (v0.6). One per game; its
 * text is src/lib/rules (built from the code that enforces each rule, never typed in).
 *
 *  - Visible by default: the first time a game is opened in this browser, it opens on its own
 *    (`auto`, on by default). Dismissing it in any way (Skip, the last step's "Got it", Escape, the
 *    close key, a tap outside) is remembered for that game in localStorage under
 *    rulesStorageKey(game) = "simp:rules:<game>", holding the RULES_VERSION read; bumping
 *    RULES_VERSION shows every game's popup once more. Storage that can't be written (private
 *    mode, a full quota) falls back to memory for this page view.
 *  - Steps: Next / Back / Skip, a row of step dots (each a key that jumps to its step), ← and → step
 *    too. The step's text is a polite live region, so a screen reader reads each new step.
 *  - The dialog contract (components/motion useDialog): focus moves in (to Next) and is trapped,
 *    Escape closes, the page behind goes inert, focus goes back to whatever opened it. role="dialog"
 *    keeps the games' Space/Enter/H/S keys quiet while it's up. Portalled to <body>: the page
 *    template's transform would trap position: fixed.
 *  - The trigger: a key that reopens it from step 1 (`triggerLabel`, "Rules" by default), styled
 *    with the page's own button classes (`triggerClassName`).
 *
 * The server HTML never holds the popup (it only knows the game after hydration reads storage), so
 * the first paint is the game as before and the popup opens on the client's first frame.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useDialog } from "@/components/motion";
import { useMounted } from "@/lib/useMounted";
import { useTopLayer } from "@/lib/useTopLayer";
import { RULES_VERSION, keyParts, rulesFor, rulesStorageKey, type RulesGame } from "@/lib/rules";
import s from "./RulesGate.module.css";

/* ── "I've read these" per game: localStorage, a memory fallback, and a tiny store over both ── */

const listeners = new Set<() => void>();
const memory = new Set<string>();
const SEEN = String(RULES_VERSION);

function readSeen(game: RulesGame): boolean {
  const key = rulesStorageKey(game);
  if (memory.has(key)) return true;
  try {
    return window.localStorage.getItem(key) === SEEN;
  } catch {
    return false;
  }
}

function markSeen(game: RulesGame) {
  const key = rulesStorageKey(game);
  memory.add(key);
  try {
    window.localStorage.setItem(key, SEEN);
  } catch {
    // storage refused: remembered for this page view only
  }
  for (const l of listeners) l();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  // another tab dismissed it (or cleared the site's storage)
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith("simp:rules:")) cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** true once this game's rules have been dismissed in this browser (server: true, so nothing renders there) */
export function useRulesSeen(game: RulesGame): boolean {
  return useSyncExternalStore(
    subscribe,
    () => readSeen(game),
    () => true,
  );
}

export type RulesGateProps = {
  game: RulesGame;
  /** open on its own while this game's rules haven't been dismissed (default true). Pass false where
   *  a popup would land unasked (a live room the page switched to by itself, a full-screen stage) */
  auto?: boolean;
  /** classes for the reopen key (the page's own buttons, e.g. "btn btn-ghost btn-sm") */
  triggerClassName?: string;
  /** the reopen key's text */
  triggerLabel?: string;
};

export function RulesGate({ game, auto = true, triggerClassName = "btn btn-ghost btn-sm", triggerLabel = "Rules" }: RulesGateProps) {
  const seen = useRulesSeen(game);
  const mounted = useMounted();
  const [asked, setAsked] = useState(false);
  const [step, setStep] = useState(0);
  const open = mounted && (asked || (auto && !seen));
  const rules = rulesFor(game);

  const close = () => {
    markSeen(game);
    setAsked(false);
    setStep(0);
  };

  return (
    <>
      <button
        type="button"
        className={triggerClassName}
        aria-haspopup="dialog"
        onClick={() => {
          setStep(0);
          setAsked(true);
        }}
      >
        {triggerLabel}
      </button>
      {open ? <RulesDialog rules={rules} step={Math.min(step, rules.steps.length - 1)} onStep={setStep} onClose={close} again={triggerLabel} /> : null}
    </>
  );
}

function RulesDialog({ rules, step, onStep, onClose, again }: { rules: ReturnType<typeof rulesFor>; step: number; onStep: (n: number) => void; onClose: () => void; again: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const id = useId();
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const n = rules.steps.length;
  const last = step === n - 1;
  const cur = rules.steps[step];
  const root = useTopLayer();

  // focus in, Tab trapped, Escape closes (and is remembered), the page inert, focus back after
  useDialog(true, panel, onClose, scrim);
  // then the forward key, not the close key: Enter walks through the steps
  useEffect(() => {
    const t = window.setTimeout(() => next.current?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(t);
  }, []);

  const go = (to: number) => onStep(Math.max(0, Math.min(n - 1, to)));
  const forward = () => (last ? onClose() : go(step + 1));

  if (!root) return null;
  return createPortal(
    <div className={s.portal}>
      <div ref={scrim} className={s.scrim} onClick={onClose} aria-hidden />
      <div
        ref={panel}
        className={s.panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight") {
            e.preventDefault();
            go(step + 1);
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            go(step - 1);
          }
        }}
      >
        <div className={s.head}>
          <p className={s.kicker}>
            <span>{rules.name}</span> · Rules
          </p>
          <button type="button" className={`btn btn-ghost btn-sm btn-icon ${s.close}`} onClick={onClose} aria-label="Close the rules">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className={s.body} aria-live="polite">
          <p className={s.count}>
            Step {step + 1} of {n}
          </p>
          <h2 id={titleId} className={s.title}>
            {cur.title}
          </h2>
          <ul id={bodyId} className={s.lines}>
            {cur.lines.map((l) => {
              const parts = keyParts(l);
              return (
                <li key={l} data-keys={parts.every((p) => p.keys) || undefined}>
                  {parts.map((p) => (p.keys ? <span key={p.text} data-keys>{p.text}</span> : p.text))}
                </li>
              );
            })}
          </ul>
        </div>

        <div className={s.dots} role="group" aria-label="Steps">
          {rules.steps.map((st, i) => (
            <button
              key={st.title}
              type="button"
              className={s.dot}
              data-on={i === step || undefined}
              data-done={i < step || undefined}
              aria-current={i === step ? "step" : undefined}
              aria-label={`Step ${i + 1} of ${n}: ${st.title}`}
              onClick={() => go(i)}
            />
          ))}
        </div>

        <div className={s.foot}>
          <button type="button" className={`btn btn-ghost btn-sm ${s.skip}`} onClick={onClose}>
            {last ? "Close" : "Skip"}
          </button>
          <div className={s.keys}>
            {step > 0 ? (
              <button type="button" className="btn btn-ghost" onClick={() => go(step - 1)}>
                Back
              </button>
            ) : null}
            <button ref={next} type="button" className="btn btn-primary" onClick={forward}>
              {last ? "Got it, let me play" : "Next"}
            </button>
          </div>
        </div>
        <p className={s.small}>Open these again any time with the {again} key.</p>
      </div>
    </div>,
    root,
  );
}
