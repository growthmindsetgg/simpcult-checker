"use client";

import { rulesFor } from "@/lib/rules";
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
import { tally } from "./tally";
import { useRouletteTier, type RouletteTier } from "./tier";
import { useScreen, type ScreenMode } from "./useScreen";
import { fmt, useRouletteGame, type RouletteGameApi } from "./useRouletteGame";
import type { WheelDriver } from "./wheelBridge";
import { devCount } from "./devCount";
import styles from "./roulette.module.css";
import { RoundResult } from "../../shared/RoundResult";
import { BigWin } from "../../shared/BigWin";
import { liveBus } from "./sound";
import { GUEST_TRIAL, guestTryNumber } from "../../shared/guest";
import { GuestBadge, GuestOffer, GuestUsed, guestBetNote } from "../../shared/GuestTrial";
import { NoPointsNote, NoPointsSeat, cantCoverMin } from "../../shared/NoPoints";
import { PayWithLabel } from "../../shared/PayWith";

/**
 * Roulette's client surface. First paint (server-rendered): the felt board, the HUD and the flat
 * SVG wheel as the stage's poster. The 3D wheel is its own chunk (three, fiber, postprocessing),
 * fetched only after the page has loaded and gone idle, mounted a step at a time, and faded in
 * over the poster once it has drawn. Without WebGL the flat wheel stays and spins on its own.
 */
const loadStage = () => import("./three/WheelStage");
const WheelStage = dynamic(loadStage, { ssr: false });

/** `at`: the screen it was opened on. Going in or out of full screen moves the drawers' host, so an open one closes */
type Drawer = { id: "rules" | "payouts" | "fairness"; at: ScreenMode } | null;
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
  const room = useRef<HTMLDivElement>(null);
  const screen = useScreen(room);
  const [drawer, setDrawer] = useState<Drawer>(null);
  const openDrawer = (id: NonNullable<Drawer>["id"]) => setDrawer({ id, at: screen.mode });
  const closeDrawer = () => setDrawer(null);
  const isOpen = (id: NonNullable<Drawer>["id"]) => drawer?.id === id && drawer.at === screen.mode;
  const native = screen.mode === "full";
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

  // an upright phone's felt is taller than its screen, so a spin can start with the page scrolled
  // and the wheel up under the menu. The stage comes down to the eye while the ball runs (the
  // stylesheet's phone block uses --follow), so the page keeps the player's place on the felt
  useEffect(() => {
    const el = stageEl.current;
    const box = room.current;
    if (game.phase !== "spinning" || !el || !box) return;
    const follow = () => {
      const off = screen.mode === "off";
      const by = off ? window.scrollY : box.scrollTop;
      // no further than the room's own foot: past it the desk rides up with the page, and the wheel with it
      const most = off ? box.getBoundingClientRect().bottom + by - window.innerHeight : box.scrollHeight - box.clientHeight;
      el.style.setProperty("--follow", `${Math.round(Math.max(0, Math.min(by, most)))}px`);
    };
    follow();
    const from = screen.mode === "off" ? window : box;
    from.addEventListener("scroll", follow, { passive: true });
    return () => {
      from.removeEventListener("scroll", follow);
      el.style.removeProperty("--follow");
    };
  }, [game.phase, screen.mode]);

  return (
    <div
      ref={room}
      className={styles.room}
      data-phase={game.phase}
      data-status={game.status}
      data-screen={screen.mode === "off" ? undefined : screen.mode}
      data-removing={game.removing || undefined}
    >
      <BigWin sound={liveBus} />
      <div className={styles.stage} ref={stageEl} data-live={live3D || undefined}>
        {/* the parts of the stage the wheel and the croupier must fit in, sized by the stylesheet while
            betting and while the ball runs: the camera (three/WheelStage.tsx) reads these two boxes */}
        <i className={styles.band} data-band="bet" aria-hidden />
        <i className={styles.band} data-band="spin" aria-hidden />
        <FlatWheel driverRef={flatDriver} tilted={tier !== null} live={tier === null} />
        {gate && tier && <Stage3D tier={tier} reducedMotion={game.reduceMotion} />}
        <div className={styles.stageFoot}>
          <p className={styles.voice} role="status" aria-live="polite" data-quiet={!!game.banner || undefined}>
            {sentence(game.say)}
          </p>
          {game.banner && (
            <div className={styles.banner} key={game.banner.key} data-testid="rl-banner">
              <span className={styles.bannerTitle}>Big win</span>
              <span className={styles.bannerAmount}>{fmt(game.banner.amount)}</span>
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

        <div className={styles.keys}>
          <div className={styles.keysText}>
            {/* v0.6: the rules popup, open on its own the first time (components/RulesGate.tsx); the
                table's own pay card (every bet and what it pays) keeps its drawer as "Payouts". The
                popup hangs off the body, which the browser doesn't draw while the room is full
                screen: there the same rules open in the room's own drawer */}
            {native ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => openDrawer("rules")}>
                Rules
              </button>
            ) : (
              <RulesGate game="roulette" />
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openDrawer("payouts")}>
              Payouts
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => openDrawer("fairness")}>
              Fairness
            </button>
          </div>
          <div className={styles.keysIcon}>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-icon"
              onClick={game.toggleMute}
              aria-pressed={game.muted}
              aria-label={game.muted ? "Turn sound on" : "Mute sound"}
            >
              <SpeakerIcon muted={game.muted} />
            </button>
            <button
              type="button"
              className={`btn btn-ghost btn-sm btn-icon ${styles.screenKey}`}
              onClick={screen.toggle}
              aria-label={screen.mode === "off" ? "Full screen" : "Leave full screen"}
              title={screen.mode === "off" ? "Full screen" : "Leave full screen (Esc)"}
              data-testid="rl-screen"
            >
              <ScreenIcon on={screen.mode !== "off"} />
              <span className={styles.screenWord} aria-hidden>
                Exit
              </span>
            </button>
          </div>
        </div>

        <Tote game={game} />

        {/* a guest's spin: its result is the wheel and the counter (pretend), then the next try or the locked card */}
        <div className={styles.side}>
          <Outcome game={game} />
        </div>

        {/* its own row between the wheel and the felt: nothing at the foot of the screen can cover it */}
        <div className={styles.actsSlot}>
          <Actions game={game} />
        </div>

        <div className={styles.boardWrap}>
          <Board layout={game.layout} result={game.result} chip={game.chip} onPlace={onPlace} onRemove={onRemove} />
        </div>

        <Hud game={game} />
      </div>

      <Sheet inRoom={native} open={isOpen("rules")} title="Rules" onClose={closeDrawer}>
        <RuleSteps />
      </Sheet>
      <Sheet inRoom={native} open={isOpen("payouts")} title="Payouts" onClose={closeDrawer}>
        <Rules />
      </Sheet>
      <Sheet inRoom={native} open={isOpen("fairness")} title="Fairness" onClose={closeDrawer}>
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

/**
 * The tote board: the last numbers, and once there are a few, how they split and which came up more
 * than once. All of it from the spins this page already holds. Phones show the numbers alone, as a strip.
 */
function Tote({ game }: { game: RouletteGameApi }) {
  const nums = game.recent.slice(0, 12);
  const t = tally(game.recent);
  return (
    <section className={styles.tote} aria-label="Last numbers" data-empty={nums.length === 0 || undefined}>
      <span className={`t-caps ${styles.toteLabel}`}>
        Last <span className={styles.toteWord}>numbers</span>
      </span>
      {nums.length === 0 ? (
        <span className={styles.toteEmpty}>No spins yet</span>
      ) : (
        <ol className={styles.pills}>
          {nums.map((r, i) => (
            <li key={r.spinId} className={styles.pill} data-color={colorOf(r.pocket)} data-first={i === 0 || undefined}>
              {r.pocket}
            </li>
          ))}
        </ol>
      )}
      {t.spins > 1 && (
        <div className={styles.split}>
          <p className={styles.splitRow}>
            <span data-color="red">{t.red} red</span>
            <span data-color="black">{t.black} black</span>
            <span data-color="green">{t.green} zero</span>
          </p>
          {t.hot.length > 0 && (
            <p className={styles.hot}>
              Repeats:{" "}
              {t.hot.map((h, i) => (
                <span key={h.n}>
                  {i > 0 && ", "}
                  <b>{h.n}</b> ×{h.times}
                </span>
              ))}
            </p>
          )}
          <p className={styles.splitNote}>Every spin starts fresh. Past numbers don’t change the next.</p>
        </div>
      )}
    </section>
  );
}

/** the end-of-round slip, beside the wheel where there's room for it */
function Outcome({ game }: { game: RouletteGameApi }) {
  const broke = isBroke(game);
  const { guest } = game;
  if (game.status === "signedOut" || game.status === "error") return null;
  // a guest has no slip: the room says how the try went, and the way back is at the top of the page
  if (guest.mode) return null;
  return (
    <RoundResult
      unit="spin"
      net={game.phase === "result" && game.result ? game.result.totalWin - game.result.total : null}
      balance={game.status === "ready" ? game.purse.balance : null}
      sp={game.lastSpin?.sp ? { stake: game.lastSpin.total, win: game.lastSpin.totalWin, left: game.lastSpin.sPoints ?? game.purse.sPoints } : null}
      roundKey={game.result?.spinId}
      againLabel={`Same bets · ${fmt(game.lastTotal)}`}
      onAgain={() => void game.spinAgain()}
      againDisabled={!game.canSpinAgain}
      againLink={broke ? { href: "/portal", label: "Earn points on the portal" } : null}
      offOnPhone
    />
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
      <div className={styles.hud} data-card>
        <GuestUsed game="roulette" session={guest.session} tone="paper" />
      </div>
    );
  }
  if (status === "signedOut") {
    return (
      <div className={styles.hud} data-card>
        <GuestOffer game="roulette" tone="paper" title="Take a seat" />
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className={styles.hud} data-card>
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
      <NoPointsNote balance={game.purse.balance} minStake={MIN_TOTAL} pay={game.pay} inSeat />
    ) : ready && total > game.serverBalance ? (
      guest.mode ? (
        `Your bet is more than your ${fmt(game.serverBalance)} pretend points. Take some chips back.`
      ) : (
        `Your bet is more than your ${fmt(game.serverBalance)} ${game.pay.sp ? "sPoints" : "points"}. Take some chips back.`
      )
    ) : guest.mode && guest.session ? null : total === 0 ? (
      `Tap the felt to place a chip. ${fmt(MIN_TOTAL)}–${fmt(MAX_TOTAL)} ${game.pay.sp ? "sPoints" : "points"} a spin.`
    ) : null;

  return (
    <div className={styles.hud} data-spinning={spinning || undefined}>
      {/* while the table opens the bar holds its place, unseen: a visitor gets the card there, and keys that
          vanish a second after they were drawn read as a fault */}
      <div className={styles.bar} data-opening={status === "loading" || undefined}>
        <div className={styles.plaque}>
          <div className={styles.plaqueCell}>
            {guest.mode && guest.session ? (
              <span className={`t-caps ${styles.engraved}`}>
                <GuestLabel n={guestTryNumber(guest.session)} />
              </span>
            ) : (
              <PayWithLabel pay={game.pay} label={guest.mode ? "Pretend points" : "Your points"} locked={spinning} className={`t-caps ${styles.engraved}`} />
            )}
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

        {broke ? (
          <div className={styles.console}>
            <NoPointsSeat balance={game.purse.balance} minStake={MIN_TOTAL} pay={game.pay} boxClass={styles.seat} keyClass={styles.spin} />
          </div>
        ) : (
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
      </div>

      <p className={styles.hint}>
        {hint ??
          (guest.mode && guest.session ? (
            // a guest at the table: the badge, and what pretend points mean, where they bet
            <span data-guest-note>
              <GuestBadge session={guest.session} /> {guestBetNote(guest.session, { running: spinning })}
            </span>
          ) : (
            <span data-howto>Spin when ready. Space works too.</span>
          ))}
      </p>
    </div>
  );
}

/** undo / take back / clear / rebet or double: one centred bar, right over the felt at every size */
function Actions({ game }: { game: RouletteGameApi }) {
  const spinning = game.phase === "spinning";
  const total = game.total;
  // nothing to arrange on the felt (the table is opening or closed, no points for a spin, a guest between
  // tries or out of them): the row keeps its place, unseen, so the board never moves under a finger
  const away = game.status !== "ready" || isBroke(game) || (game.guest.mode && game.guest.phase !== "ready");
  return (
    <div className={styles.acts} role="group" aria-label="Your chips" data-away={away || undefined}>
      <button type="button" className={styles.act} onClick={game.undo} disabled={spinning || game.spent || game.history.length === 0} aria-keyshortcuts="Control+Z">
        <ActIcon d="M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3" />
        Undo
      </button>
      {/* a tap on the felt takes a chip back while this is on (a mouse can also right click a chip) */}
      <button type="button" className={styles.act} onClick={() => game.setRemoving(!game.removing)} aria-pressed={game.removing} disabled={spinning || (total === 0 && !game.removing)}>
        <ActIcon d={game.removing ? "M5 12.5l4.5 4.5L19 7.5" : "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M8.5 12h7"} />
        {game.removing ? "Done" : "Take back"}
      </button>
      <button type="button" className={styles.act} onClick={game.clear} disabled={spinning || (total === 0 && !game.spent)}>
        <ActIcon d="M6 6l12 12M18 6L6 18" />
        Clear
      </button>
      {total === 0 && game.lastLayout ? (
        <button type="button" className={styles.act} onClick={game.rebet} disabled={spinning}>
          <ActIcon d="M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4" />
          Rebet
        </button>
      ) : (
        <button type="button" className={styles.act} onClick={game.double} disabled={spinning || total === 0 || total * 2 > MAX_TOTAL}>
          <ActIcon d="M4 8.5C4 6.6 7.1 5 11 5s7 1.6 7 3.5S14.9 12 11 12 4 10.4 4 8.5zM4 8.5v6C4 16.4 7.1 18 11 18s7-1.6 7-3.5v-6" />
          Double
        </button>
      )}
    </div>
  );
}

const ActIcon = ({ d }: { d: string }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

/** the rules popup's own steps (lib/rules), laid out as one page for the drawer full screen uses */
function RuleSteps() {
  return (
    <div className={styles.steps}>
      {rulesFor("roulette").steps.map((s) => (
        <section key={s.title}>
          <h3>{s.title}</h3>
          <ul>
            {s.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </section>
      ))}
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

/** `inRoom`: the browser is showing the room alone (full screen), so the drawer has to hang inside it */
function Sheet({ inRoom, open, title, onClose, children }: { inRoom: boolean; open: boolean; title: string; onClose: () => void; children: ReactNode }) {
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
    (inRoom && document.fullscreenElement) || document.body,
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

/** four corners, turned out to go full screen and in to leave it */
function ScreenIcon({ on }: { on: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={on ? "M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" : "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"} />
    </svg>
  );
}
