"use client";
/**
 * The guest trial's faces (rules and storage: ./guest.ts). Every game uses the same three:
 *  - GuestOffer: what a signed-out visitor sees where the bets go: "Play free as a guest" (opens a
 *    small inline form for the guest name) or "Sign in";
 *  - GuestBadge: "guest · name · try 2 of 3", next to the balance while the tries last;
 *  - GuestUsed: the locked card, once this game's tries are used, with the games that still have some.
 * The name never leaves the browser: the form has no action and its field no `name`, so nothing is
 * ever submitted or put in a URL.
 */
import { sentence } from "@/lib/sentence";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { eligibleMemeLabels, eligibleNftNames, eligibleShort } from "@/lib/eligible";
import { GUEST_GAMES, GUEST_TRIAL, fmtPoints, guestResultLine, guestTriesLeft, guestTryNumber, type GuestGame, type GuestSession } from "./guest";
import { useGuest, useGuestSession } from "./useGuest";
import s from "./GuestTrial.module.css";

export { guestBetNote } from "./guest";
export type GuestTone = "paper" | "night";

const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** "Real points need a signed-in wallet holding …" in one short line (the full list: WhatCounts) */
export function eligibleLine(): string {
  return eligibleNftNames().length || eligibleMemeLabels().length ? eligibleShort() : "";
}

/** the full list of what unlocks real points (src/lib/eligible.ts, Simp Cult first), folded away */
export function WhatCounts() {
  const nfts = eligibleNftNames();
  const memes = eligibleMemeLabels();
  if (!nfts.length && !memes.length) return null;
  return (
    <details className={s.qualifies}>
      <summary>Who earns real points?</summary>
      <p>
        {eligibleLine()}
        {nfts.length ? <> NFTs: {nfts.join(", ")}.</> : null}
        {memes.length ? <> Memecoins: {memes.join(", ")}.</> : null}
      </p>
    </details>
  );
}

function keyCls(tone: GuestTone, primary: boolean) {
  if (primary) return "btn btn-primary";
  return tone === "paper" ? "btn btn-ghost btn-on-paper" : "btn btn-ghost";
}

/**
 * "Play free as a guest" or "Sign in". With the trial off, or storage this browser won't keep, only
 * "Sign in" is offered.
 */
export function GuestOffer({ game, tone, title, onStart }: { game: GuestGame; tone: GuestTone; title: string; /** the tries have begun (a game can hand the keyboard to its play key) */ onStart?: () => void }) {
  const { available, start } = useGuest(game);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const fieldId = `${id}-name`;
  const hintId = `${id}-hint`;
  const errId = `${id}-err`;
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  return (
    <div className={s.card} data-tone={tone} data-guest="offer">
      <span className={s.stamp}>{available ? `${GUEST_TRIAL.rounds} free tries` : "Members only"}</span>
      <p className={s.title}>{title}</p>
      <p className={s.body}>
        {available
          ? `Play ${GUEST_TRIAL.rounds} rounds free, no sign-in, with ${fmtPoints(GUEST_TRIAL.startPoints)} pretend points each. Sign in to play for real ones.`
          : "Sign in to play with your SIMP Points."}
      </p>
      {!open ? (
        <div className={s.keys}>
          {available ? (
            <button type="button" className={keyCls(tone, true)} onClick={() => setOpen(true)} aria-expanded={false}>
              Play free as a guest
            </button>
          ) : null}
          <Link href="/join" className={keyCls(tone, !available)}>
            Sign in
          </Link>
          {!available && GUEST_TRIAL.enabled ? <span className={s.hint}>Guest play needs this browser to keep site data.</span> : null}
        </div>
      ) : (
        <form
          className={s.form}
          noValidate
          onSubmit={(e) => {
            // never a real submit: the name stays in this browser
            e.preventDefault();
            const why = start(name);
            setError(why);
            if (why) {
              input.current?.focus();
              return;
            }
            // up to the game: on a phone this form stands a screen below it. The live room stays put
            if (!GUEST_GAMES[game].live) {
              const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
              window.scrollTo({ top: 0, behavior: still ? "auto" : "smooth" });
            }
            onStart?.();
          }}
        >
          <label className={s.label} htmlFor={fieldId}>
            Your guest name
          </label>
          <input
            ref={input}
            id={fieldId}
            className={s.input}
            type="text"
            inputMode="text"
            autoComplete="off"
            autoCapitalize="words"
            spellCheck={false}
            enterKeyHint="go"
            required
            aria-required="true"
            aria-invalid={error ? true : undefined}
            aria-describedby={`${hintId} ${errId}`}
            maxLength={GUEST_TRIAL.name.max * 2}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
          />
          <p id={hintId} className={s.hint}>
            {GUEST_TRIAL.name.min}–{GUEST_TRIAL.name.max} letters or numbers. It stays in this browser.
          </p>
          <p id={errId} className={s.error} role="alert" aria-live="assertive">
            {error ? sentence(error) : ""}
          </p>
          <div className={s.keys}>
            <button type="submit" className={keyCls(tone, true)}>
              Start playing
            </button>
            <button
              type="button"
              className={keyCls(tone, false)}
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
            >
              Back
            </button>
          </div>
          <WhatCounts />
        </form>
      )}
    </div>
  );
}

/** "guest · name · try 2 of 3" */
export function GuestBadge({ session }: { session: GuestSession }) {
  return (
    <span className={s.badge} data-guest="badge" title="Pretend points: nothing you win or lose as a guest is kept">
      <span className={s.badgeWord}>Guest ·</span>
      <span className={s.badgeName}>{session.name}</span>
      <span className={s.badgeTry}>
        <span aria-hidden>· </span>try {guestTryNumber(session)} of {GUEST_TRIAL.rounds}
      </span>
    </span>
  );
}

/** one other game, while the guest still has tries there */
function MoreTries({ game }: { game: GuestGame }) {
  const left = guestTriesLeft(useGuestSession(game));
  if (!left) return null;
  const g = GUEST_GAMES[game];
  return (
    <li>
      <Link href={g.href} className="link">
        {cap(g.name)}
      </Link>{" "}
      · {left} left
    </li>
  );
}

/** this game's tries are used: how the last one went (pretend), and the ways to keep playing */
export function GuestUsed({ game, session, tone }: { game: GuestGame; session: GuestSession; tone: GuestTone }) {
  const line = guestResultLine(session.round ?? session.last);
  const others = (Object.keys(GUEST_GAMES) as GuestGame[]).filter((g) => g !== game);
  return (
    <div className={s.card} data-tone={tone} data-guest="used" role="status" aria-live="polite">
      <span className={s.stamp}>Guest · {session.name}</span>
      <p className={s.title}>That was your last free try here.</p>
      {line ? <p className={s.result}>{cap(line)}</p> : null}
      <p className={s.body}>Sign in to keep playing for real points, or use your free tries in another game:</p>
      <ul className={s.more}>
        {others.map((g) => (
          <MoreTries key={g} game={g} />
        ))}
      </ul>
      <div className={s.keys}>
        <Link href="/join" className={keyCls(tone, true)}>
          Sign in
        </Link>
      </div>
      <WhatCounts />
    </div>
  );
}
