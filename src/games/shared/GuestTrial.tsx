"use client";
/**
 * The guest trial's faces (rules and storage: ./guest.ts). Every game uses the same four:
 *  - GuestOffer: where a signed-out visitor used to see only "sign in": "Sign in" or "Try once as
 *    a guest", which opens a small inline form for the guest name (required), with what guest play
 *    means for points and what a wallet needs to hold for real ones;
 *  - GuestBadge: "guest · name · pretend points", next to the balance while the try runs;
 *  - GuestUsed: the locked card, on every page once the try is used;
 *  - GuestElsewhere: the try is under way in another game.
 * The name never leaves the browser: the form has no action and its field no `name`, so nothing is
 * ever submitted or put in a URL.
 */
import { sentence } from "@/lib/sentence";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { eligibleMemeLabels, eligibleNftNames, eligibleShort } from "@/lib/eligible";
import { GUEST_GAMES, GUEST_TRIAL, fmtPoints, guestResultLine, type GuestSession } from "./guest";
import { useGuest } from "./useGuest";
import s from "./GuestTrial.module.css";

export type GuestTone = "paper" | "night";

const cap = (t: string) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** "Real points need a signed-in wallet holding …" in one short line (the full list: WhatCounts) */
export function eligibleLine(): string {
  return eligibleNftNames().length || eligibleMemeLabels().length ? eligibleShort() : "";
}

/** the full list of what unlocks real points (src/lib/eligible.ts, Simp Cult first) */
export function WhatCounts() {
  const nfts = eligibleNftNames();
  const memes = eligibleMemeLabels();
  if (!nfts.length && !memes.length) return null;
  return (
    <p className={s.qualifies}>
      <strong>What counts for real points:</strong>
      {nfts.length ? <> NFTs: {nfts.join(", ")}.</> : null}
      {memes.length ? <> Memecoins: {memes.join(", ")}.</> : null}
    </p>
  );
}

/** the short line a guest sees where they bet */
export function guestBetNote(): string {
  return `Pretend points: as a guest you can't win or lose real SIMP Points. ${eligibleLine()}`.trim();
}

function keyCls(tone: GuestTone, primary: boolean) {
  if (primary) return "btn btn-primary";
  return tone === "paper" ? "btn btn-ghost btn-on-paper" : "btn btn-ghost";
}

/** what guest play is, and what unlocks real points (the researched list, Simp Cult first) */
export function GuestNotice({ full = false }: { full?: boolean }) {
  return (
    <>
      <p className={s.body}>
        Guests play one game with {fmtPoints(GUEST_TRIAL.startPoints)} pretend points. You can&apos;t win or lose real SIMP Points, and nothing is kept or sent anywhere. {eligibleLine()}
      </p>
      {full ? <WhatCounts /> : null}
    </>
  );
}

/**
 * "Sign in" or "Try once as a guest". `what`: the round in this game's words ("spin", "hand",
 * "round"); `lead`: the game's own first line. With the trial off, or storage this browser won't
 * keep, only "Sign in" is offered.
 */
export function GuestOffer({ tone, title, what, lead }: { tone: GuestTone; title: string; what: string; lead?: ReactNode }) {
  const { available, start } = useGuest();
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
      <span className={s.stamp}>{available ? "Sign in, or try once" : "Sign in to play"}</span>
      <p className={s.title}>{title}</p>
      <p className={s.body}>
        {lead ?? "Sign in to play with your SIMP Points."}
        {available ? ` Or try one ${what} as a guest, with pretend points.` : ""}
      </p>
      {!open ? (
        <div className={s.keys}>
          <Link href="/join" className={keyCls(tone, true)}>
            Sign in
          </Link>
          {available ? (
            <button type="button" className={keyCls(tone, false)} onClick={() => setOpen(true)} aria-expanded={false}>
              Try once as a guest
            </button>
          ) : null}
          {tone === "paper" ? (
            <Link href="/#earn" className={keyCls(tone, false)}>
              How to earn points
            </Link>
          ) : null}
          {!available && GUEST_TRIAL.enabled ? <span className={s.hint}>Guest play needs this browser to keep site data. Sign in to play.</span> : null}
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
            if (why) input.current?.focus();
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
            {GUEST_TRIAL.name.min}–{GUEST_TRIAL.name.max} characters: letters, numbers, spaces and . _ -. It stays in this browser.
          </p>
          <p id={errId} className={s.error} role="alert" aria-live="assertive">
            {error ?? ""}
          </p>
          <GuestNotice full />
          <div className={s.keys}>
            <button type="submit" className={keyCls(tone, true)}>
              Start my guest try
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
        </form>
      )}
    </div>
  );
}

/** "guest · name · pretend points" */
export function GuestBadge({ session }: { session: GuestSession }) {
  return (
    <span className={s.badge} data-guest="badge" title="Pretend points: nothing you win or lose as a guest is kept">
      Guest · {session.name} · Pretend points
    </span>
  );
}

/** the try is used: what it did (pretend), and the way to keep playing */
export function GuestUsed({ session, tone }: { session: GuestSession; tone: GuestTone }) {
  const r = session.round ?? session.last;
  const line = guestResultLine(r);
  const where = r ? GUEST_GAMES[r.game].name : null;
  return (
    <div className={s.card} data-tone={tone} data-guest="used" role="status" aria-live="polite">
      <span className={s.stamp}>Guest · {session.name}</span>
      <p className={s.title}>You’ve used your guest try</p>
      {line ? (
        <p className={s.result}>
          {where ? `${cap(where)}: ` : ""}
          {sentence(line)}
        </p>
      ) : null}
      <p className={s.body}>Sign in to keep playing. {eligibleLine()}</p>
      <WhatCounts />
      <div className={s.keys}>
        <Link href="/join" className={keyCls(tone, true)}>
          Sign in
        </Link>
        {tone === "paper" ? (
          <Link href="/#earn" className={keyCls(tone, false)}>
            How to earn points
          </Link>
        ) : null}
      </div>
    </div>
  );
}

/** the try is under way in another game: one game per guest, so it's finished there */
export function GuestElsewhere({ session, tone, onGo }: { session: GuestSession; tone: GuestTone; onGo?: () => void }) {
  const r = session.round;
  if (!r) return null;
  const g = GUEST_GAMES[r.game];
  return (
    <div className={s.card} data-tone={tone} data-guest="elsewhere" role="status">
      <span className={s.stamp}>Guest · {session.name}</span>
      <p className={s.title}>Your guest try is under way</p>
      <p className={s.body}>
        It&apos;s on {g.name}{g.live ? "'s live round" : ""}. A guest plays one game: finish it there, or sign in to play here.
      </p>
      <div className={s.keys}>
        {onGo ? (
          <button type="button" className={keyCls(tone, true)} onClick={onGo}>
            Go to {g.name}
          </button>
        ) : (
          <Link href={g.href} className={keyCls(tone, true)}>
            Go to {g.name}
          </Link>
        )}
        <Link href="/join" className={keyCls(tone, false)}>
          Sign in
        </Link>
      </div>
    </div>
  );
}
