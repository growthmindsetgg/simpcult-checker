"use client";
/**
 * The end-of-round slip every game shows under its controls: what the last round did to your
 * points, the balance it left, "play again" with the same stake, and the way back to the games.
 *
 * It sits in the page (never over the stage, never a popup), so fast games keep their pace and the
 * win effects stay visible. Before the first round it holds its place with the way back only, so
 * nothing jumps when the first result lands.
 */
import { sentence } from "@/lib/sentence";
import Link from "next/link";
import { useEffect, useRef } from "react";
import type { SpRound } from "./purse";
import s from "./RoundResult.module.css";

const fmt = (n: number) => Math.abs(n).toLocaleString("en-US");

export type RoundResultProps = {
  /** what the last finished round did to your points (win minus stake); null before the first */
  net: number | null;
  /** the balance after it (null while it's being read back) */
  balance: number | null;
  /** "spin", "hand", "fight", "race" */
  unit: string;
  /** a different id each round, so the slip re-enters for every result */
  roundKey?: string | number | null;
  againLabel: string;
  /** without it there's no "play again" key (the way on stands somewhere else on the page) */
  onAgain?: () => void;
  againDisabled?: boolean;
  /**
   * a new round is out: the last result stays, dimmed, and the again key keeps its place (and the
   * keyboard's focus) until the new result lands
   */
  running?: boolean;
  /** the arena games have no other play key on screen at the result: this one is lit */
  primary?: boolean;
  /** move keyboard focus to "play again" when a result lands (long shows only) */
  focusOnResult?: boolean;
  /** a short extra line, e.g. "your win is logged and will land shortly." */
  note?: string | null;
  /** pretend points (dev/preview demo) */
  demo?: boolean;
  /** what the slip says before the first result ("" for nothing, e.g. signed out: then only the way back shows, with no slip around it) */
  idle?: string;
  /** phones: leave it out (the game's pinned HUD already shows the result and the play key) */
  offOnPhone?: boolean;
  /**
   * in place of "play again", also before the first round: a link (a signed-in wallet that can't
   * cover the smallest stake gets the way to the portal instead of a dead key; games/shared/NoPoints.tsx)
   */
  againLink?: { href: string; label: string } | null;
  /** the round was staked with sPoints: a win is in Points, a loss is in sPoints (`net` only sets the tone) */
  sp?: SpRound | null;
};

export function RoundResult({ net, balance, unit, roundKey, againLabel, onAgain, againDisabled, running, primary, focusOnResult, note, demo, idle, offOnPhone, againLink, sp }: RoundResultProps) {
  const againRef = useRef<HTMLButtonElement>(null);
  const slipRef = useRef<HTMLElement>(null);
  const done = net !== null;
  // an sPoints stake: show what moved, in its own unit (Points in, or sPoints out)
  const shown = !sp ? net : sp.win > 0 ? sp.win : -sp.stake;
  const word = demo ? "pretend points" : sp && (shown ?? 0) < 0 ? "sPoints" : "points";
  const tone = !done ? "idle" : (shown ?? 0) > 0 ? "up" : (shown ?? 0) < 0 ? "down" : "flat";

  useEffect(() => {
    if (!done || !focusOnResult) return;
    // a long show: you may have scrolled away (to skip, to read the cards); bring the result to you
    const el = slipRef.current;
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.top < 64 || r.bottom > window.innerHeight) {
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
      }
    }
    againRef.current?.focus({ preventScroll: true });
  }, [done, focusOnResult, roundKey]);

  return (
    <section ref={slipRef} className={s.slip} data-tone={tone} data-phone-off={offOnPhone || undefined} data-running={(done && running) || undefined} data-bare={(!done && idle === "") || undefined} aria-label={`Last ${unit}`}>
      <div className={s.readout} key={roundKey ?? "idle"} role="status" aria-live="polite" aria-atomic>
        {done ? (
          <>
            <span className={s.label}>Last {unit}</span>
            <strong className={s.net}>
              {(shown ?? 0) > 0 ? "+" : (shown ?? 0) < 0 ? "−" : "±"}
              {fmt(shown ?? 0)}
              <small> {word}</small>
            </strong>
            <span className={s.balance}>{balance === null ? "Balance updating…" : sp ? `Balance: ${fmt(balance)} points · ${fmt(sp.left)} sPoints` : `Balance: ${fmt(balance)}`}</span>
            {sp && sp.win > 0 && sp.stake > 0 ? <span className={s.note}>Won with {fmt(sp.stake)} sPoints, paid in points.</span> : null}
            {note ? <span className={s.note}>{sentence(note)}</span> : null}
          </>
        ) : (
          <span className={s.label}>{idle ?? `Your result appears here after each ${unit}.`}</span>
        )}
      </div>
      <div className={s.keys}>
        {againLink ? (
          <Link href={againLink.href} className={`btn ${primary ? "btn-primary" : "btn-ghost"} ${s.key}`}>
            {againLink.label}
          </Link>
        ) : done && onAgain ? (
          <button
            ref={againRef}
            type="button"
            className={`btn ${primary ? "btn-primary" : "btn-ghost"} ${s.key}`}
            onClick={() => againDisabled || onAgain()}
            disabled={againDisabled && !running}
            aria-disabled={againDisabled || undefined}
          >
            {againLabel}
          </button>
        ) : null}
        <Link href="/games" className={`btn btn-ghost ${s.key}`}>
          All games
        </Link>
      </div>
    </section>
  );
}
