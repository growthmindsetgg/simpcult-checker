"use client";

import { sentence } from "@/lib/sentence";
import dynamic from "next/dynamic";
import Link from "next/link";
import { memo, startTransition, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CHIPS, MAX_TOTAL, MIN_TOTAL, colorOf } from "../config";
import { useDialog } from "@/components/motion";
import { RulesGate } from "@/components/RulesGate";
import { Board, chipText, chipTone } from "./Board";
import { FlatWheel } from "./FlatWheel";
import { Fairness } from "./Fairness";
import { Rules } from "./Rules";
import { useRouletteTier, type RouletteTier } from "./tier";
import { fmt, useRouletteGame, type RouletteGameApi } from "./useRouletteGame";
import type { WheelDriver } from "./wheelBridge";
import { devCount } from "./devCount";
import styles from "./roulette.module.css";
import { RoundResult } from "../../shared/RoundResult";
import { BigWin } from "../../shared/BigWin";
import { liveBus } from "./sound";
import { GUEST_TRIAL, guestTryNumber } from "../../shared/guest";
import { GuestBadge, GuestOffer, GuestUsed, guestBetNote } from "../../shared/GuestTrial";
import { NoPointsNote, cantCoverMin } from "../../shared/NoPoints";

/**
 * Roulette's client surface. First paint (server-rendered): the felt board, the HUD and the flat
 * SVG wheel as the stage's poster. The 3D wheel is its own chunk (three, fiber, postprocessing),
 * fetched only after the page has loaded and gone idle, mounted a step at a time, and faded in
 * over the poster once it has drawn. Without WebGL the flat wheel stays and spins on its own.
 */
const loadStage = () => import("./three/WheelStage");
const WheelStage = dynamic(loadStage, { ssr: false });

type Drawer = "rules" | "fairness" | null;
type IdleWindow = Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };

/** opens after the load event and the next idle slot (or `timeout` ms): the 3D chunk never competes with first paint */
function useIdleGate(enabled: boolean, timeout = 1200): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled || open) return;
    const w = window as IdleWindow;
    let idle = 0;
    let timer = 0;
    const go = () => {
      void loadStage();
      startTransition(() => setOpen(true));
    };
    const schedule = () => {
      if (w.requestIdleCallback) idle = w.requestIdleCallback(go, { timeout });
      else timer = window.setTimeout(go, 200);
    };
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => {
      window.removeEventListener("load", schedule);
      if (idle) w.cancelIdleCallback?.(idle);
      if (timer) clearTimeout(timer);
    };
  }, [enabled, open, timeout]);
  return open;
}

export function RouletteGame() {
  devCount("RouletteGame");
  const tier = useRouletteTier();
  const flatDriver = useRef<WheelDriver | null>(null);
  const game = useRouletteGame({ flatDriver });
  const [drawer, setDrawer] = useState<Drawer>(null);
  const want3D = !!tier;
  const gate = useIdleGate(want3D);
  const live3D = want3D && game.stageReady;

  const undoRef = useRef(game.undo);
  // the board is memoised: hand it callbacks that never change, reading the live game through a ref
  const gameRef = useRef(game);
  useEffect(() => {
    undoRef.current = game.undo;
    gameRef.current = game;
  });
  const onPlace = useCallback((spot: string) => gameRef.current.tap(spot), []);
  const onRemove = useCallback((spot: string) => gameRef.current.remove(spot), []);
  // Space spins (not while typing or on a control); Ctrl/Cmd+Z undoes the last chip
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        if (t?.closest("input, textarea, [contenteditable]")) return;
        e.preventDefault();
        undoRef.current();
        return;
      }
      if (e.code !== "Space" || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (t?.closest("input, textarea, select, button, a, summary, [contenteditable], [role=dialog]")) return;
      e.preventDefault();
      void game.spinRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [game.spinRef]);

  // big wins: a short zoom punch on the stage (game-feel, large tier)
  const stageEl = useRef<HTMLDivElement>(null);
  const bannerKey = game.banner?.key;
  useEffect(() => {
    if (!bannerKey || game.reduceMotion || !stageEl.current?.animate) return;
    const a = stageEl.current.animate([{ transform: "scale(1)" }, { transform: "scale(1.025)", offset: 0.22 }, { transform: "scale(1)" }], {
      duration: 420,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
    });
    return () => a.cancel();
  }, [bannerKey, game.reduceMotion]);

  return (
    <div className={styles.room} data-phase={game.phase} data-status={game.status}>
      <BigWin sound={liveBus} />
      <div className={styles.stage} ref={stageEl} data-live={live3D || undefined}>
        <FlatWheel driverRef={flatDriver} tilted={tier !== null} live={tier === null} />
        {gate && tier && <Stage3D tier={tier} reducedMotion={game.reduceMotion} />}
        <div className={styles.stageFoot}>
          <p className={styles.voice} role="status" aria-live="polite" data-quiet={!!game.banner || undefined}>
            {sentence(game.say)}
          </p>
          {game.banner && (
            <div className={styles.banner} key={game.banner.key} data-testid="rl-banner">
              <span className={styles.bannerTitle}>Big win</span>
              <span className={styles.bannerAmount}>+{fmt(game.banner.amount)}</span>
            </div>
          )}
        </div>
      </div>

      <div className={styles.table}>
        <header className={styles.head}>
          <nav aria-label="breadcrumb" className={styles.crumb}>
            <Link href="/games" className="link tap">
              All games
            </Link>
          </nav>
          <h1 className={`t-h1 ${styles.title}`}>Roulette</h1>
        </header>

        <div className={styles.rail}>
          <Marquee game={game} />
          {isBroke(game) ? null : <Actions game={game} className={styles.railActions} />}
          <div className={styles.railKeys}>
            {/* v0.6: the rules popup, open on its own the first time (components/RulesGate.tsx); the
                table's own pay card (every bet and what it pays) keeps its drawer as "Payouts" */}
            <RulesGate game="roulette" />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDrawer("rules")}>
              Payouts
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDrawer("fairness")}>
              Fairness
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-icon"
              onClick={game.toggleMute}
              aria-pressed={game.muted}
              aria-label={game.muted ? "Turn sound on" : "Mute sound"}
            >
              <SpeakerIcon muted={game.muted} />
            </button>
          </div>
        </div>

        <div className={styles.boardWrap}>
          <Board
            layout={game.layout}
            result={game.result}
            chip={game.chip}
            onPlace={onPlace}
            onRemove={onRemove}
          />
        </div>

        <Hud game={game} />
      </div>

      <Sheet open={drawer === "rules"} title="Payouts" onClose={() => setDrawer(null)}>
        <Rules />
      </Sheet>
      <Sheet open={drawer === "fairness"} title="Check every spin" onClose={() => setDrawer(null)}>
        <Fairness
          hash={game.hash}
          nonce={game.nonce}
          clientSeed={game.clientSeed}
          seedValid={game.seedValid}
          onSeedChange={game.setClientSeed}
          onNewSeed={game.newClientSeed}
          lastSpin={game.lastSpin}
          verification={game.verification}
          recent={game.recent}
          disabled={game.phase === "spinning"}
        />
      </Sheet>
    </div>
  );
}

/** memoised: the HUD re-renders on every game update; the canvas tree must not */
const Stage3D = memo(function Stage3D({ tier, reducedMotion }: { tier: NonNullable<RouletteTier>; reducedMotion: boolean }) {
  return <WheelStage quality={tier.quality} constrained={tier.constrained} software={tier.software} reducedMotion={reducedMotion} className={styles.canvas} />;
});

// ── last numbers ────────────────────────────────────────────────────────────

function Marquee({ game }: { game: RouletteGameApi }) {
  const nums = game.recent.slice(0, 12);
  return (
    <div className={styles.marquee} aria-label="Last numbers">
      <span className={`t-caps ${styles.marqueeLabel}`}>Last</span>
      {nums.length === 0 ? (
        <span className={styles.marqueeEmpty}>No spins yet</span>
      ) : (
        <ol className={styles.marqueeList}>
          {nums.map((r, i) => (
            <li key={r.spinId} className={styles.pill} data-color={colorOf(r.pocket)} data-first={i === 0 || undefined}>
              {r.pocket}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

// ── HUD ─────────────────────────────────────────────────────────────────────

/** signed in with less than the smallest spin, wheel at rest: the reason and the way to the portal, no dead keys */
const isBroke = (game: RouletteGameApi) =>
  game.status === "ready" && !game.guest.mode && game.phase !== "spinning" && cantCoverMin(game.serverBalance, MIN_TOTAL);

/** a guest's points label; a phone has no room for the badge, so the try rides here */
function GuestLabel({ n }: { n: number }) {
  return (
    <>
      <span className={styles.tryLong}>Pretend points</span>
      <span className={styles.tryShort}>
        Pretend · try {n}/{GUEST_TRIAL.rounds}
      </span>
    </>
  );
}

function Hud({ game }: { game: RouletteGameApi }) {
  devCount("Hud");
  const { status, phase, total, guest } = game;
  const spinning = phase === "spinning";
  const ready = status === "ready";

  // the guest try (games/shared/guest.ts), for a signed-out visitor or one playing as a guest here:
  // every try used (once this page's own spin has had its moment on screen), or offered
  const guestSide = status === "signedOut" || guest.mode;
  if (guestSide && guest.session && (guest.phase === "locked" || (guest.phase === "settled" && !guest.showing))) {
    return (
      <div className={styles.hud}>
        <GuestUsed game="roulette" session={guest.session} tone="paper" />
      </div>
    );
  }
  if (status === "signedOut") {
    return (
      <div className={styles.hud}>
        <GuestOffer game="roulette" tone="paper" title="Take a seat" />
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className={styles.hud}>
        <Slip
          stamp="Back soon"
          title="Roulette isn’t available right now"
          action={
            <button type="button" className="btn btn-ghost btn-on-paper btn-sm" onClick={game.retry}>
              Try again
            </button>
          }
        >
          We couldn’t load your points. Please try again in a minute.
        </Slip>
      </div>
    );
  }

  const broke = isBroke(game);
  const hint: ReactNode =
    status === "loading" ? (
      "Opening the table…"
    ) : broke ? (
      <NoPointsNote balance={game.serverBalance} minStake={MIN_TOTAL} />
    ) : ready && total > game.serverBalance ? (
      guest.mode ? (
        `Your bet is more than your ${fmt(game.serverBalance)} pretend points. Take some chips back.`
      ) : (
        "Your bet is more than your balance. Take some chips back."
      )
    ) : guest.mode && guest.session ? null : total === 0 ? (
      `Tap the felt to place a chip. ${fmt(MIN_TOTAL)}–${fmt(MAX_TOTAL)} points a spin.`
    ) : null;

  return (
    <div className={styles.hud} data-spinning={spinning || undefined}>
      <div className={styles.plaque}>
        <div className={styles.plaqueCell}>
          <span className={`t-caps ${styles.engraved}`}>{guest.mode && guest.session ? <GuestLabel n={guestTryNumber(guest.session)} /> : guest.mode ? "Pretend points" : "Your points"}</span>
          <span className={styles.balance} data-testid="rl-balance">
            {ready ? fmt(game.balance) : "—"}
          </span>
        </div>
        <div className={styles.plaqueCell}>
          <span className={`t-caps ${styles.engraved}`}>Bet</span>
          <span className={styles.stake} data-testid="rl-total">
            {fmt(total)}
          </span>
        </div>
        <div className={styles.plaqueCell} data-zero={!game.result?.totalWin || undefined}>
          <span className={`t-caps ${styles.engraved}`}>Won</span>
          <span className={styles.stake}>
            <span id={game.winId} data-testid="rl-win">
              0
            </span>
          </span>
        </div>
      </div>

      {broke ? null : (
        <div className={styles.console}>
          <div className={styles.rack} role="radiogroup" aria-label="Chip value">
            {CHIPS.map((c) => (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={game.chip === c}
                aria-label={`${fmt(c)} point chip`}
                className={styles.rackChip}
                data-tone={chipTone(c)}
                onClick={() => game.setChip(c)}
                onKeyDown={(e) => {
                  const i = CHIPS.indexOf(c as (typeof CHIPS)[number]);
                  const next = e.key === "ArrowRight" || e.key === "ArrowDown" ? i + 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? i - 1 : null;
                  if (next === null) return;
                  e.preventDefault();
                  const n = CHIPS[(next + CHIPS.length) % CHIPS.length];
                  game.setChip(n);
                  (e.currentTarget.parentElement?.children[(next + CHIPS.length) % CHIPS.length] as HTMLElement | undefined)?.focus();
                }}
                tabIndex={game.chip === c ? 0 : -1}
              >
                <span className={styles.chipFace}>{chipText(c)}</span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`btn btn-primary btn-xl ${styles.spin}`}
            onClick={() => void game.spin()}
            disabled={!game.canSpin && !spinning}
            aria-busy={spinning}
            aria-disabled={spinning || !game.canSpin}
            aria-keyshortcuts="Space"
            data-testid="rl-spin"
          >
            Spin
          </button>
        </div>
      )}

      {broke ? null : <Actions game={game} className={styles.hudActions} />}

      {/* a guest's spin: its result is the wheel and the counter (pretend), then the next try or the locked card */}
      <RoundResult
        unit="spin"
        net={!guest.mode && game.phase === "result" && game.result ? game.result.totalWin - game.result.total : null}
        balance={ready ? game.serverBalance : null}
        roundKey={game.result?.spinId}
        againLabel={`Same bets · ${fmt(game.lastTotal)}`}
        onAgain={() => void game.spinAgain()}
        againDisabled={!game.canSpinAgain}
        againLink={broke ? { href: "/portal", label: "Earn points on the portal" } : null}
        idle={guest.mode ? "" : undefined}
        offOnPhone
      />

      <p className={styles.hint}>
        {hint ??
          (guest.mode && guest.session ? (
            // a guest at the table: the badge, and what pretend points mean, where they bet
            <span data-guest-note>
              <GuestBadge session={guest.session} /> {guestBetNote(guest.session)}
            </span>
          ) : (
            <span data-howto>Spin when ready. Space works too.</span>
          ))}
      </p>
    </div>
  );
}

/** undo / clear / rebet or double: in the HUD on wide screens, in the rail over the felt on phones */
function Actions({ game, className }: { game: RouletteGameApi; className: string }) {
  const spinning = game.phase === "spinning";
  const total = game.total;
  if (game.status !== "ready" && game.status !== "loading") return null;
  // a guest between tries, or out of them: nothing to arrange on the felt. Between tries the row
  // keeps its place, unseen, so the phone's board doesn't jump under a finger
  const away = game.guest.mode && game.guest.phase !== "ready";
  if (away && (game.guest.phase === "none" || game.guest.phase === "locked")) return null;
  return (
    <div className={`${styles.actions} ${className}`} data-away={away || undefined}>
      <button type="button" className="btn btn-ghost btn-sm" onClick={game.undo} disabled={spinning || game.spent || game.history.length === 0} aria-keyshortcuts="Control+Z">
        Undo
      </button>
      {/* a tap on the felt takes a chip back while this is on (a mouse can also right click a chip) */}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => game.setRemoving(!game.removing)} aria-pressed={game.removing} disabled={spinning || (total === 0 && !game.removing)}>
        {game.removing ? "Done" : "Take back"}
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={game.clear} disabled={spinning || (total === 0 && !game.spent)}>
        Clear
      </button>
      {total === 0 && game.lastLayout ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={game.rebet} disabled={spinning}>
          Rebet
        </button>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" onClick={game.double} disabled={spinning || total === 0 || total * 2 > MAX_TOTAL}>
          Double
        </button>
      )}
    </div>
  );
}

function Slip({ stamp, title, action, children }: { stamp: string; title: string; action: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.slip}>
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

function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  useDialog(open, ref, onClose, scrim);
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

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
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
