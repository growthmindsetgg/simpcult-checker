"use client";
/**
 * BoostPanel (v0.6): the fight's power boost, shown under the stage while a live fight is on.
 *
 * Bettors pick a corner they back (entrant 0 = RED, 1 = BLUE), see what the boost costs (the
 * higher of half the round's real pot and twice their own stake on that fighter; the server
 * confirms the price and never charges more than the one shown), read what a boost
 * does (and that it never changes the fight), and confirm. Guests, signed-out viewers and viewers without a bet see why they can't
 * boost. All the rules live in live/boost.ts (boostView) and the server (live/core.ts boost).
 *
 * Props (every one comes straight from the room's hook, `const g = useLiveArena(game)`):
 *  - `view`     g.boostView      the panel's state, both corners' prices and why not
 *  - `boosting` g.boosting       the corner being boosted right now (null: none)
 *  - `message`  g.boostMessage   the last boost's outcome this round ({ ok, text } or null)
 *  - `onBoost`  g.boost          (pick, cost) => Promise<boolean>: buy one at the price shown
 *  - `demo`     optional         demo mode (pretend points): says so
 *
 *   <BoostPanel view={g.boostView} boosting={g.boosting} message={g.boostMessage} onBoost={g.boost} demo={demo} />
 *
 * Renders nothing outside a fight's show (and always for the Derby).
 */
import { sentence } from "@/lib/sentence";
import { useState } from "react";
import { BOOST, type BoostView } from "../live/boost";
import s from "./boostPanel.module.css";

export type BoostPanelProps = {
  view: BoostView;
  boosting: number | null;
  message: { ok: boolean; text: string } | null;
  onBoost: (pick: number, cost: number) => Promise<boolean> | boolean | void;
  demo?: boolean;
  /** paying with sPoints */
  sp?: boolean;
};

const fmt = (n: number) => n.toLocaleString("en-US");

export function BoostPanel({ view, boosting, message, onBoost, demo = false, sp = false }: BoostPanelProps) {
  const pts = sp ? "sPoints" : "points";
  /** the corner waiting for your confirm (-1: none) */
  const [confirming, setConfirming] = useState(-1);
  const open = view.state === "open";
  // boosts closed (or used up) while a confirm was up: it doesn't carry over to the next fight
  if (!open && confirming !== -1) setConfirming(-1);
  if (view.state === "hidden") return null;
  const chosen = open ? view.options.find((o) => o.pick === confirming) : undefined;
  const busy = boosting !== null;

  return (
    <section className={s.panel} aria-label="Power boost" data-state={view.state}>
      <div className={s.head}>
        <h2 className={s.title}>
          <svg className={s.bolt} viewBox="0 0 16 24" aria-hidden>
            <path d="M10 0 1 14h6l-2 10 10-15H9z" />
          </svg>
          Power boost
        </h2>
        <span className={s.hint}>{open ? sentence(view.note) : "Powers up a fighter on screen for everyone watching"}</span>
      </div>

      {!open ? (
        <p className={s.note} role="status">
          {sentence(view.note)}
        </p>
      ) : chosen ? (
        <div className={s.confirm} data-corner={chosen.corner} role="group" aria-label={`Confirm the boost for ${chosen.name}`}>
          <p className={s.ask}>
            Boost <strong>{chosen.name}</strong> ({chosen.corner} corner) for <strong>{fmt(chosen.cost)}</strong> {demo ? "pretend " : ""}
            {pts}?
          </p>
          <p className={s.fair}>{view.back ? BOOST.backLine : BOOST.fairnessLine}</p>
          {demo || !view.back ? (
            <p className={s.small}>
              {demo ? "Pretend points: no real points move." : sp ? "sPoints spent on a boost don\u2019t come back." : "Counts as points spent in games this week. Points spent on a boost don\u2019t come back."}
            </p>
          ) : null}
          {chosen.why ? (
            <p className={s.why} role="status">
              {sentence(chosen.why)}
            </p>
          ) : null}
          <div className={s.actions}>
            <button
              type="button"
              className={`btn btn-primary ${s.go}`}
              disabled={busy || !!chosen.why}
              onClick={async () => {
                const ok = await onBoost(chosen.pick, chosen.cost);
                if (ok) setConfirming(-1);
              }}
            >
              {boosting === chosen.pick ? "Boosting…" : `Confirm boost · ${fmt(chosen.cost)}`}
            </button>
            <button type="button" className={`btn btn-ghost ${s.back}`} disabled={busy} onClick={() => setConfirming(-1)}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className={s.corners}>
            {view.options.map((o) => (
              <button
                key={o.pick}
                type="button"
                className={s.corner}
                data-corner={o.corner}
                disabled={busy || !!o.why}
                title={o.why ?? undefined}
                aria-describedby={o.why ? `boost-why-${o.pick}` : undefined}
                onClick={() => setConfirming(o.pick)}
              >
                <span className={s.cornerTag}>{o.corner}</span>
                <span className={s.cornerName}>{o.name}</span>
                <span className={s.cost}>{o.why ? "Can't boost" : `Boost · ${fmt(o.cost)} ${pts}`}</span>
                {o.why ? (
                  <span className={s.cornerWhy} id={`boost-why-${o.pick}`}>
                    {sentence(o.why)}
                  </span>
                ) : (
                  <span className={s.cornerWhy}>You have {fmt(o.own)} on this fighter</span>
                )}
              </button>
            ))}
          </div>
          <p className={s.fair}>{view.back ? BOOST.backLine : BOOST.fairnessLine}</p>
        </>
      )}

      {message ? (
        <p className={s.message} data-ok={message.ok ? "1" : undefined} role="status" aria-live="polite">
          {sentence(message.text)}
        </p>
      ) : null}
    </section>
  );
}
