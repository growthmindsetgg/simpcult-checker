"use client";

import { sentence } from "@/lib/sentence";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { PLAY } from "@/lib/server/playrules";
import { SPINS } from "@/lib/shop/prices";
import Link from "next/link";
import { createPortal } from "react-dom";
import { BET_STEPS } from "../config";
import { CasinoLazy } from "@/casino/CasinoLazy";
import { setDowngradeHold, useQuality } from "@/casino/quality";
import { ThreeDToggle } from "@/casino/ThreeDToggle";
import { useDialog } from "@/components/motion";
import { RulesGate } from "@/components/RulesGate";
import { RoundResult } from "../../shared/RoundResult";
import { BigWin } from "../../shared/BigWin";
import { liveBus, music } from "./sound";
import { GuestBadge, GuestOffer, GuestUsed, guestBetNote } from "../../shared/GuestTrial";
import { NoPointsNote, NoPointsSeat, ShortNote, cantCoverMin } from "../../shared/NoPoints";
import { PayWithLabel } from "../../shared/PayWith";
import { keepFocus } from "../../shared/keepFocus";
import { DomMachine } from "./DomMachine";
import { Paytable } from "./Paytable";
import { Fairness } from "./Fairness";
import { StageStill } from "./StageStill";
import { StageFallback } from "./StageFallback";
import { useCabinetClock } from "./three/live";
import type { SpinsLeft } from "./spinsLeft";
import { fmt, useCasino, useSlotGame, type ReelsDriver, type SlotGameApi } from "./useSlotGame";
import styles from "./slot.module.css";

/**
 * how long the page waits for a 3D stage to register before falling back to the DOM machine. Phones
 * get the room by default now, and a mid phone on a busy connection can take well over 15 s to
 * fetch and start it: only a stage that never shows up at all falls back.
 */
const STAGE_GRACE_MS = 30000;
/**
 * Intro grace. The main one is 16 s of the stage's own clock (three/live.ts), so a slow device whose
 * intro runs long in wall time still finishes it. These wall-clock caps only catch a stuck stage:
 * one that registered but never drew, or one that draws so rarely its clock barely moves.
 */
const NO_FRAME_GRACE_MS = 30000;
const SLOW_STAGE_GRACE_MS = 60000;

type Drawer = "paytable" | "fairness" | null;

/**
 * The slot page's client surface: the full-bleed stage (3D cabinet when the
 * device can take it, the DOM machine otherwise) with the HUD over it.
 */
export function SlotGame() {
  const quality = useQuality();
  const [forceDom, setForceDom] = useState(false);
  const [introGrace, setIntroGrace] = useState(false);
  // not known yet (the server's page, the first render) counts as the stage: most devices take it, and
  // the keys then stand where they will stay
  const stageExpected = quality !== "low" && !forceDom;

  const domDriver = useRef<ReelsDriver | null>(null);
  const { controls, introDone } = useCasino();
  const clock = useCabinetClock();

  // a stage whose GPU context is lost would leave blank reels: fall back to the DOM machine
  useEffect(() => {
    const lost = () => setForceDom(true);
    window.addEventListener("simp:stage-lost", lost);
    return () => window.removeEventListener("simp:stage-lost", lost);
  }, []);
  // a stage that never shows up must not lock the machine: fall back to the DOM reels
  useEffect(() => {
    if (!stageExpected || controls) return;
    const t = setTimeout(() => setForceDom(true), STAGE_GRACE_MS);
    return () => clearTimeout(t);
  }, [stageExpected, controls]);
  // nor may a stage whose intro never finishes: 16 s of its own clock, or the wall-clock caps for a stuck one
  useEffect(() => {
    if (!controls || introDone) return;
    const t = setTimeout(() => setIntroGrace(true), clock.live ? SLOW_STAGE_GRACE_MS : NO_FRAME_GRACE_MS);
    return () => clearTimeout(t);
  }, [controls, introDone, clock.live]);
  const graceOver = introGrace || (!!controls && clock.graceOver);
  const game = useSlotGame({ domDriver, stageExpected, introGraceOver: graceOver });

  const [drawer, setDrawer] = useState<Drawer>(null);

  // the stage may not be torn down mid-spin (a cabinet stop() in flight would never settle):
  // a runtime drop to the DOM machine waits for the reels
  const spinningRef = useRef(game.spinning);
  useEffect(() => {
    spinningRef.current = game.spinning;
  });
  useEffect(() => {
    setDowngradeHold(() => spinningRef.current);
    return () => setDowngradeHold(null);
  }, []);
  // switching 3D back on gives the new stage a fresh grace period
  const on3D = (on: boolean) => {
    if (!on) return;
    setForceDom(false);
    setIntroGrace(false);
  };

  // Space spins (not while typing, not on key repeat, not when a control has focus)
  const spinRef = useRef(game.spin);
  useEffect(() => {
    spinRef.current = game.spin;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, button, a, summary, [contenteditable], [role=dialog]")) return;
      e.preventDefault();
      void spinRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // large wins: a zoom punch on the whole view at the moment of impact (game-feel, large tier).
  // A view-level transform, so the camera stays the director's.
  const stageEl = useRef<HTMLDivElement>(null);
  const bannerKey = game.banner?.key;
  const bannerTier = game.banner?.tier;
  useEffect(() => {
    if (!bannerKey || game.reduceMotion || !stageEl.current?.animate) return;
    const peak = bannerTier === "mega" ? 1.028 : 1.018;
    const a = stageEl.current.animate([{ transform: "scale(1)" }, { transform: `scale(${peak})`, offset: 0.22 }, { transform: "scale(1)" }], {
      duration: 420,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
    });
    return () => a.cancel();
  }, [bannerKey, bannerTier, game.reduceMotion]);

  const dom = <DomMachine game={game} driverRef={domDriver} />;

  return (
    <div className={styles.room} data-mode={stageExpected ? "stage" : "dom"}>
      <BigWin sound={liveBus} />
      <div className={styles.stage} ref={stageEl}>
        {stageExpected ? (
          <>
            <StageFallback>
              <CasinoLazy mode="play" fallback={null} className={styles.canvas} />
            </StageFallback>
            <StageStill />
          </>
        ) : (
          <div className={styles.domWrap}>{dom}</div>
        )}
      </div>

      <Hud game={game} stage={stageExpected} onOpen={setDrawer} on3D={on3D} />

      <Sheet open={drawer === "paytable"} title="Payouts" onClose={() => setDrawer(null)}>
        <Paytable art={game.art} bet={game.bet} />
      </Sheet>
      <Sheet
        open={drawer === "fairness"}
        title="Check every spin"
        onClose={() => {
          // a seed left too short would keep Spin grey with nothing by the machine to say why
          if (!game.seedValid) game.newClientSeed();
          setDrawer(null);
        }}
      >
        <Fairness
          hash={game.hash}
          clientSeed={game.clientSeed}
          seedValid={game.seedValid}
          onSeedChange={game.setClientSeed}
          onNewSeed={game.newClientSeed}
          lastSpin={game.lastSpin}
          verification={game.verification}
          recent={game.recent}
          disabled={game.spinning}
        />
      </Sheet>

      <p className={styles.credits}>
        {game.credits.length > 0 && <>Art: {sentence(game.credits.join(". "))}. </>}
        Not affiliated with Monad or the Monad Foundation.
      </p>
    </div>
  );
}

// ── HUD ─────────────────────────────────────────────────────────────────────

function Hud({
  game,
  stage,
  onOpen,
  on3D,
}: {
  game: SlotGameApi;
  stage: boolean;
  onOpen: (d: Drawer) => void;
  on3D: (on: boolean) => void;
}) {
  const { status, spinning, bet, canSpin, canAfford, stageReady, controls, guest } = game;
  const ready = status === "ready";
  // the guest try (games/shared/guest.ts), for a signed-out visitor or one playing as a guest here:
  // its card, once every try is used and this page's own spin has had its moment on screen
  const guestSide = status === "signedOut" || guest.mode;
  const guestCard =
    guestSide && guest.session && (guest.phase === "locked" || (guest.phase === "settled" && !guest.showing)) ? (
      <GuestUsed game="slot" session={guest.session} tone="paper" />
    ) : null;
  // no seat: signed out (the offer), or a guest whose tries are used (its card)
  const signedOut = status === "signedOut" || !!guestCard;
  // signed in with less than the smallest bet (and no spin out): the reason and the way to the portal, no dead keys
  const broke = ready && !signedOut && !guest.mode && !spinning && cantCoverMin(game.serverBalance, BET_STEPS[0]);
  const intro = stage && !stageReady;
  // the last spin as the player has seen it: its win counted out. Until then a new result isn't told anywhere
  const told = game.toldSpin;
  const running = spinning || told !== game.lastSpin;
  // which gate opened the machine: the stage's intro finishing, or the grace timer (a stage that stalled)
  const unlock = !stage ? "dom" : !stageReady ? "locked" : game.introDone ? "intro" : "grace";

  // a guest's tries have begun: the keyboard goes from the form to Spin, as soon as it can be pressed
  const spinKey = useRef<HTMLButtonElement>(null);
  const seated = useRef(false);
  useEffect(() => {
    if (!seated.current || !canSpin) return;
    seated.current = false;
    if (!document.activeElement || document.activeElement === document.body) spinKey.current?.focus({ preventScroll: true });
  }, [canSpin]);

  return (
    <div className={styles.hud} data-spinning={spinning} data-status={status} data-unlock={unlock}>
      {/* the machine's voice; on a big win the amount takes this line (it never sits over the reels) */}
      <div className={styles.voiceSlot} data-stage={stage || undefined}>
        {stage && (
          <p className={styles.hudVoice} role="status" aria-live="polite" data-quiet={!!game.banner || undefined}>
            {sentence(game.say)}
          </p>
        )}
        {game.banner && (
          <div className={styles.banner} key={`banner-${game.banner.key}`} data-testid="slot-banner" data-tier={game.banner.tier}>
            <span className={styles.bannerTitle}>{game.banner.tier === "mega" ? "Mega win" : "Big win"}</span>
            <span className={styles.bannerAmount}>+{fmt(game.banner.amount)}</span>
          </div>
        )}
      </div>

      <div className={styles.hudRow} data-seated={!(signedOut || status === "error") || undefined}>
        {/* left: the brass plaque once you're seated; until then the ticket that says why not stands in its place */}
        {guestCard ? (
          guestCard
        ) : signedOut ? (
          <GuestOffer game="slot" tone="paper" title="Take a seat" onStart={() => (seated.current = true)} />
        ) : status === "error" ? (
          <Slip
            stamp="Back soon"
            title="The Simp Machine isn’t available right now"
            action={
              <button type="button" className="btn btn-ghost btn-on-paper btn-sm" onClick={game.retry}>
                Try again
              </button>
            }
          >
            We couldn’t load your points. Please try again in a minute.
          </Slip>
        ) : (
          <div className={styles.plaque}>
            <div className={styles.plaqueCell}>
              <PayWithLabel pay={game.pay} label={guest.mode ? "Pretend points" : "Your points"} locked={spinning} className={`t-caps ${styles.engraved}`} />
              <span className={styles.balance} data-long={game.balance >= 1e6 || undefined} data-testid="slot-balance">
                {ready ? fmt(game.balance) : "—"}
              </span>
            </div>
            <div className={styles.plaqueCell} data-zero={game.lastWin === 0}>
              <span className={`t-caps ${styles.engraved}`}>This spin</span>
              <span className={styles.thisSpin}>
                <span id={game.winId} data-testid="slot-win">
                  0
                </span>
              </span>
            </div>
          </div>
        )}

        {/* centre: bet + the one neon button (only once you're seated) */}
        <div className={styles.console}>
          {signedOut || status === "error" ? null : broke ? (
            <NoPointsSeat balance={game.purse.balance} minStake={BET_STEPS[0]} pay={game.pay} boxClass={styles.bet} keyClass={styles.spin} />
          ) : (
            <>
              <div className={styles.bet} role="group" aria-label="Points per spin" onMouseDown={keepFocus}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  onClick={() => game.changeBet(-1)}
                  disabled={spinning || bet === BET_STEPS[0]}
                  aria-label="Fewer points per spin"
                >
                  <BetGlyph />
                </button>
                <div className={styles.betValue}>
                  <strong>{fmt(bet)}</strong>
                  <span>per spin</span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  onClick={() => game.changeBet(1)}
                  disabled={spinning || bet === BET_STEPS[BET_STEPS.length - 1]}
                  aria-label="More points per spin"
                >
                  <BetGlyph plus />
                </button>
              </div>
              <button
                ref={spinKey}
                type="button"
                className={`btn btn-primary btn-xl ${styles.spin}`}
                onClick={() => void game.spin()}
                disabled={!canSpin && !spinning}
                aria-busy={spinning}
                aria-disabled={spinning || !canSpin}
                aria-keyshortcuts="Space"
              >
                Spin
              </button>
            </>
          )}
        </div>

        <div className={styles.side} onMouseDown={keepFocus}>
          {/* v0.6: the rules popup, open on its own the first time (components/RulesGate.tsx) */}
          <RulesGate game="slot" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen("paytable")}>
            Payouts
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen("fairness")}>
            Fairness
          </button>
          {/* not mid-spin: tearing the stage down would strand the reels */}
          <ThreeDToggle className="btn btn-ghost btn-sm" disabled={spinning} onChange={on3D} />
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-icon"
            onClick={game.toggleMute}
            aria-pressed={game.muted}
            aria-label={game.muted ? "Turn sound on" : "Mute sound"}
          >
            <SpeakerIcon muted={game.muted} />
          </button>
          <MusicKey />
        </div>
      </div>

      {/* a guest's spin shows its result on the reels, the counter and then the locked card (pretend, never
          "again"), and an empty seat has none: no tray for either, only for a signed-in player */}
      {signedOut || status === "error" || guest.mode ? null : (
        <RoundResult
          unit="spin"
          net={told ? told.totalWin - told.bet : null}
          balance={told?.balance ?? (ready && !running ? game.purse.balance : null)}
          sp={told?.sp ? { stake: told.bet, win: told.totalWin, left: told.sPoints ?? game.purse.sPoints } : null}
          roundKey={told?.spinId}
          running={running}
          againLabel={`Spin again · ${fmt(bet)}`}
          onAgain={broke ? undefined : () => void game.spin()}
          againDisabled={spinning || !canSpin}
          offOnPhone
        />
      )}

      <p className={styles.hint}>
        {intro ? (
          <>
            The lights are coming up.{" "}
            {/* the slot's one skip control (the stage shows its own only on the home hero) */}
            {controls && (
              <button type="button" className={`${styles.textBtn} ${styles.skip}`} onClick={() => controls.skipIntro()}>
                Skip
              </button>
            )}
          </>
        ) : status === "loading" ? (
          "Opening the room…"
        ) : signedOut || status === "error" ? null : guest.mode && guest.session ? (
          // a guest at the machine: the badge, and what pretend points mean, where they spin
          <span data-guest-note>
            <GuestBadge session={guest.session} />{" "}
            {canAfford ? guestBetNote(guest.session, { running }) : `That's more than your ${fmt(game.serverBalance)} pretend points: lower the bet.`}
          </span>
        ) : broke ? (
          <NoPointsNote inSeat balance={game.purse.balance} minStake={BET_STEPS[0]} pay={game.pay} />
        ) : ready && !canAfford ? (
          <ShortNote what="spin" sp={game.pay.sp} />
        ) : ready ? (
          <>
            {(canSpin || spinning) && <span data-howto>{stage ? "Pull the lever, or press Space. " : "Spin when ready. Space works too. "}</span>}
            <SpinsLeftNote left={game.spinsLeft} />
          </>
        ) : null}
      </p>
    </div>
  );
}

/** a cream pit slip: title and one short line, the action on the right (or below, `stack`, for two keys) */
function Slip({
  stamp,
  title,
  action,
  stack = false,
  children,
}: {
  stamp: string;
  title: string;
  action: ReactNode;
  stack?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={styles.slip} data-stack={stack || undefined}>
      <span className={styles.slipStamp}>{stamp}</span>
      <div className={styles.slipText}>
        <p className={styles.slipTitle}>{title}</p>
        <p className={styles.slipBody}>{children}</p>
      </div>
      <div className={styles.slipAction}>{action}</div>
    </div>
  );
}

const noopSubscribe = () => () => {};

// ── drawers ─────────────────────────────────────────────────────────────────

function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  // the wallet picker's contract: focus in (the close key first), Tab trapped, the room behind inert,
  // focus back to the opener. Escape's listener holds still across re-renders (onClose is inline and
  // the HUD re-renders through the intro), so the first press closes the drawer.
  useDialog(open, ref, onClose, scrim);
  // portalled to <body>: the page template animates a transform, which would trap position: fixed
  const mounted = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  if (!mounted) return null;
  return createPortal(
    <div className={styles.portal}>
      <div ref={scrim} className={styles.scrim} data-open={open} onClick={onClose} aria-hidden />
      <div ref={ref} className={styles.sheet} data-open={open} role="dialog" aria-modal="true" aria-label={title} inert={!open}>
        <div className={styles.sheetHead}>
          <h2 className={styles.sheetTitle}>{title}</h2>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={onClose} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <div className={styles.sheetBody}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** − / + drawn, not typed: a typed minus and plus sit off-centre in a square key */
function BetGlyph({ plus = false }: { plus?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d={plus ? "M6 12h12M12 6v12" : "M6 12h12"} />
    </svg>
  );
}

/** the lounge loop behind the spins, on or off (the speaker key still mutes everything) */
function MusicKey() {
  const on = useSyncExternalStore(music.subscribe, music.on, () => true);
  return (
    <button type="button" className="btn btn-ghost btn-sm btn-icon" onClick={music.toggle} aria-pressed={!on} aria-label={on ? "Turn music off" : "Turn music on"}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M9 17.5V6l10-2v11.5" />
        <circle cx="6.5" cy="17.5" r="2.5" />
        <circle cx="16.5" cy="15.5" r="2.5" />
        {!on && <path d="M3.5 3.5l17 17" />}
      </svg>
    </button>
  );
}

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      {muted ? (
        <path d="M16 9.5l5 5M21 9.5l-5 5" />
      ) : (
        <>
          <path d="M15.5 9a4 4 0 0 1 0 6" />
          <path d="M18 6.5a7.5 7.5 0 0 1 0 11" />
        </>
      )}
    </svg>
  );
}

/** the slot's limits: the rule before the first spin, then what's left, then where to play on */
function SpinsLeftNote({ left }: { left: SpinsLeft | null }) {
  if (!left) return <span>{`${PLAY.spins.hour} spins an hour, ${PLAY.spins.day} a day.`}</span>;
  if (Math.min(left.hour, left.day) > 0)
    return <span>{left.day <= left.hour ? `${left.day} spin${left.day === 1 ? "" : "s"} left today.` : `${left.hour} spin${left.hour === 1 ? "" : "s"} left this hour, ${left.day} today.`}</span>;
  if (left.extra) return <span>{`${left.extra} bought spin${left.extra === 1 ? "" : "s"} left.`}</span>;
  return (
    <span>
      No spins left {left.hour > 0 ? "today" : left.day > 0 ? "this hour" : "for now"}.{" "}
      <Link href="/games/live" className="tap">
        Play the live arena
      </Link>
      , it has no limit, or{" "}
      <Link href="/stake" className="tap">
        get {SPINS.spins} more spins
      </Link>
      .
    </span>
  );
}
