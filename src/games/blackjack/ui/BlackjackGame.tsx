"use client";

import { sentence } from "@/lib/sentence";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BET_STEPS } from "../config";
import type { Action } from "../engine";
import type { HandResponse } from "../types";
import { sayTotal } from "../view";
import { useReducedMotion, useTier } from "@/casino/quality";
import { ThreeDToggle } from "@/casino/ThreeDToggle";
import { useDialog } from "@/components/motion";
import { RulesGate } from "@/components/RulesGate";
import { StageGuard } from "../../arena/ui/StageGuard";
import { DomTable } from "./DomTable";
import { Fairness, Rules } from "./Drawers";
import { getStage, setStage, subscribeStage } from "./scene";
import { TableLazy } from "./TableLazy";
import { Totals } from "./Totals";
import { setBetPreview } from "./preview";
import { fmt, useBlackjack, type BlackjackApi } from "./useBlackjack";
import styles from "./blackjack.module.css";
import { RoundResult } from "../../shared/RoundResult";
import { BigWin } from "../../shared/BigWin";
import { liveBus } from "./sound";
import { GuestBadge, GuestOffer, GuestUsed, guestBetNote } from "../../shared/GuestTrial";
import { NoPointsNote, NoPointsSeat, ShortNote, cantCoverMin } from "../../shared/NoPoints";
import { PayWithLabel } from "../../shared/PayWith";
import type { SpRound } from "../../shared/purse";
import { keepFocus } from "../../shared/keepFocus";
import { whyGrey } from "./whyGrey";

type Drawer = "rules" | "fairness" | null;

const SERVER_STAGE = { ready: false, failed: false };

/**
 * The 21 page's client surface: the DOM table (server-rendered, the first
 * paint), the 3D table fading in over it when the device runs the casino's 3D
 * tier, and the HUD. The game never waits for the 3D table: both draw the same
 * timed scene, so a hand can start on the DOM table and finish in 3D.
 */
export function BlackjackGame() {
  const tier = useTier();
  const reduced = useReducedMotion();
  const game = useBlackjack();
  const stage = useSyncExternalStore(subscribeStage, getStage, () => SERVER_STAGE);
  const wants3D = !!tier && tier.quality !== "low" && !stage.failed;
  const [drawer, setDrawer] = useState<Drawer>(null);

  // a stage that was switched off starts over next time
  useEffect(() => {
    if (!wants3D) setStage({ ready: false });
  }, [wants3D]);

  // keyboard: Space / Enter deal, H hit, S stand, D double, P split, ←/→ bet
  const apiRef = useRef(game);
  useEffect(() => {
    apiRef.current = game;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      const g = apiRef.current;
      const k = e.key.toLowerCase();
      const onControl = !!t?.closest("button, a, summary");
      if ((e.code === "Space" || e.key === "Enter") && !onControl && !g.live) {
        e.preventDefault();
        void g.deal();
        return;
      }
      const map: Record<string, Action> = { h: "hit", s: "stand", d: "double", p: "split" };
      if (map[k] && g.live) {
        e.preventDefault();
        void g.move(map[k]);
        return;
      }
      if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !onControl && !g.live) {
        e.preventDefault();
        g.changeBet(e.key === "ArrowRight" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // between hands the bet's chips stand ready on the felt (3D table), growing and shrinking with it
  const nextBet = game.status === "ready" && !game.live ? game.bet : null;
  useEffect(() => {
    setBetPreview(nextBet);
    return () => setBetPreview(null);
  }, [nextBet]);

  // a blackjack: one short zoom punch on the whole view (game-feel, large tier; skipped for reduced motion)
  const stageEl = useRef<HTMLDivElement>(null);
  const bannerKey = game.banner?.key;
  useEffect(() => {
    if (!bannerKey || reduced || !stageEl.current?.animate) return;
    try {
      const a = stageEl.current.animate([{ transform: "scale(1)" }, { transform: "scale(1.016)", offset: 0.22 }, { transform: "scale(1)" }], {
        duration: 420,
        easing: "cubic-bezier(0.23, 1, 0.32, 1)",
      });
      return () => a.cancel();
    } catch {
      return; // no punch: the banner still says it
    }
  }, [bannerKey, reduced]);

  return (
    <div className={styles.room} data-mode={wants3D ? "stage" : "dom"} data-testid="bj-room">
      <BigWin sound={liveBus} />
      <div className={styles.stage} ref={stageEl}>
        <DomTable covered={wants3D && stage.ready} />
        {/* a 3D table that can't be fetched or breaks goes away alone: the flat one under it plays on */}
        {tier && (
          <StageGuard game={wants3D ? "on" : "off"}>
            <TableLazy
              enabled={wants3D}
              quality={tier.quality === "high" ? "high" : "mid"}
              constrained={tier.constrained}
              reducedMotion={reduced}
              className={styles.canvasWrap}
            />
          </StageGuard>
        )}
      </div>

      <Hud game={game} onOpen={setDrawer} />

      <Sheet open={drawer === "rules"} title="House rules and payouts" onClose={() => setDrawer(null)}>
        <Rules bet={game.bet} />
      </Sheet>
      <Sheet
        open={drawer === "fairness"}
        title="Check every hand"
        onClose={() => {
          // a seed left too short would keep Deal grey with nothing on the table to say why
          if (!game.seedValid) game.newClientSeed();
          setDrawer(null);
        }}
      >
        <Fairness
          hash={game.hash}
          nonce={game.nonce}
          live={game.live ? game.hand : null}
          clientSeed={game.clientSeed}
          seedValid={game.seedValid}
          onSeedChange={game.setClientSeed}
          onNewSeed={game.newClientSeed}
          lastHand={game.lastHand}
          verification={game.verification}
          recent={game.recent}
          disabled={game.busy}
        />
      </Sheet>

      <p className={styles.credits}>SIMP Points are play points, never money. Not affiliated with Monad or the Monad Foundation.</p>
    </div>
  );
}

// ── HUD ─────────────────────────────────────────────────────────────────────

const MOVES: { action: Action; label: string; key: string; cls: string }[] = [
  { action: "hit", label: "Hit", key: "H", cls: "btn-primary" },
  { action: "stand", label: "Stand", key: "S", cls: "btn-monad" },
  { action: "double", label: "Double", key: "D", cls: "btn-ghost" },
  { action: "split", label: "Split", key: "P", cls: "btn-ghost" },
];

const COUNT_MS = 600;

/** a win runs up to its sum, for a guest and a member alike */
function WinCount({ to }: { to: number }) {
  const el = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const show = (k: number) => (node.textContent = `+${fmt(Math.round(to * (1 - (1 - k) ** 3)))}`);
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, now - t0) / COUNT_MS);
      show(k);
      if (k < 1) raf = requestAnimationFrame(step);
    };
    show(0);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [to]);
  return <span ref={el}>{`+${fmt(to)}`}</span>;
}

function Hud({ game, onOpen }: { game: BlackjackApi; onOpen: (d: Drawer) => void }) {
  const { status, busy, bet, live, hand, guest } = game;
  const reduced = useReducedMotion();
  // the guest try (games/shared/guest.ts), for a signed-out visitor or one playing as a guest here:
  // used (once this page's own hand has had its moment on screen), or under way in another game
  const guestSide = status === "signedOut" || guest.mode;
  const guestCard =
    guestSide && guest.session && (guest.phase === "locked" || (guest.phase === "settled" && !guest.showing)) ? (
      <GuestUsed game="blackjack" session={guest.session} tone="paper" />
    ) : null;
  // no seat: signed out (the offer), or a guest whose tries are used (its card)
  const signedOut = status === "signedOut" || !!guestCard;
  const ready = status === "ready";
  // signed in with less than the smallest bet, between hands: the reason and the way to the portal, no dead Deal key
  const broke = ready && !signedOut && !guest.mode && !live && !busy && cantCoverMin(game.serverBalance, BET_STEPS[0]);
  const t = hand?.table;
  // a new deal has begun: the last hand's figures are over the moment its cards leave the felt
  const shown = t && !(busy && t.phase === "done") ? t : null;
  const enabled: Record<Action, boolean> = {
    hit: game.legal.hit,
    stand: game.legal.stand,
    double: game.canDouble,
    split: game.canSplit,
  };
  const net = game.lastNet;
  const running = live || busy;
  const last = game.lastHand;
  const thisHand = live && t ? `${fmt(t.staked)} in` : net === null ? "0" : net > 0 ? `+${fmt(net)}` : net === 0 ? "Push" : `−${fmt(-net)}`;
  const tone = live ? "up" : net === null || net === 0 ? "flat" : net > 0 ? "up" : "down";

  // played with Tab and Enter: a key that greys out or goes takes the focus with it, so the next one
  // gets it: Deal, then Hit (or the move just made), then Deal again. A click moves nothing
  const keys = useRef<Partial<Record<Action | "deal", HTMLButtonElement | null>>>({});
  const nextKey = useRef<Action | "deal" | null>(null);
  const byKeys = (e: MouseEvent, key: Action | "deal") => {
    nextKey.current = e.detail === 0 ? key : null;
  };
  const { canDeal } = game;
  useEffect(() => {
    const want = nextKey.current;
    if (!want || busy) return;
    const all = keys.current;
    const key = !live ? all.deal : want !== "deal" && all[want]?.disabled === false ? all[want] : all.hit?.disabled === false ? all.hit : all.stand;
    if (!key || key.disabled) return;
    if (!live) nextKey.current = null;
    // gone elsewhere meanwhile (or never lost): theirs
    if (!document.activeElement || document.activeElement === document.body) key.focus({ preventScroll: true });
  }, [busy, live, canDeal, hand]);

  return (
    <div className={styles.hud} data-status={status} data-busy={busy || undefined} data-bj-hud>
      <div className={styles.voiceSlot}>
        {!signedOut && status !== "error" && (
          <p className={styles.voice} role="status" aria-live="polite" data-quiet={!!game.banner || undefined} data-testid="bj-voice">
            {sentence(game.say)}
          </p>
        )}
        {!signedOut && status !== "error" && <Totals table={shown} />}
        {shown && <p className="sr-only">{describeTable(shown)}</p>}
        {game.banner && (
          <div className={styles.banner} key={`banner-${game.banner.key}`} data-testid="bj-banner">
            <span className={styles.bannerTitle}>{game.banner.title}</span>
            <span className={styles.bannerAmount}>+{fmt(game.banner.amount)}</span>
          </div>
        )}
      </div>

      <div className={styles.hudRow}>
        {guestCard ? (
          guestCard
        ) : signedOut ? (
          <GuestOffer game="blackjack" tone="paper" title="Take a seat" onStart={() => (nextKey.current = "deal")} />
        ) : status === "error" ? (
          <Slip
            stamp="Back soon"
            title="21 isn’t available right now"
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
              <PayWithLabel pay={game.pay} label={guest.mode ? "Pretend points" : "Your points"} locked={live || busy} className={`t-caps ${styles.engraved}`} />
              <span className={styles.balance} data-long={game.balance >= 1e6 || undefined} data-testid="bj-balance">
                {ready ? fmt(game.balance) : "—"}
              </span>
            </div>
            <div className={styles.plaqueCell}>
              <span className={`t-caps ${styles.engraved}`}>This hand</span>
              <span className={styles.thisHand} data-tone={tone} data-testid="bj-net">
                {!live && net !== null && net > 0 && !reduced ? <WinCount key={hand?.handId} to={net} /> : thisHand}
              </span>
            </div>
          </div>
        )}

        <div className={styles.console}>
          {signedOut || status === "error" ? null : broke ? (
            <NoPointsSeat balance={game.purse.balance} minStake={BET_STEPS[0]} pay={game.pay} boxClass={styles.bet} keyClass={styles.deal} />
          ) : live ? (
            <div className={styles.moves} role="group" aria-label="Your move">
              {MOVES.map((m) => (
                <button
                  key={m.action}
                  ref={(el) => {
                    keys.current[m.action] = el;
                  }}
                  type="button"
                  className={`btn ${m.cls} btn-lg ${styles.move}`}
                  onClick={(e) => {
                    byKeys(e, m.action);
                    void game.move(m.action);
                  }}
                  disabled={!enabled[m.action]}
                  aria-keyshortcuts={m.key}
                  data-testid={`bj-${m.action}`}
                >
                  <span>{m.label}</span>
                  <kbd aria-hidden>{m.key}</kbd>
                </button>
              ))}
              <p className={styles.why}>{t && whyGrey(t, game.serverBalance)}</p>
            </div>
          ) : (
            <>
              <div className={styles.bet} role="group" aria-label="Points per hand" onMouseDown={keepFocus}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  onClick={() => game.changeBet(-1)}
                  disabled={busy || bet === BET_STEPS[0]}
                  aria-label="Fewer points per hand"
                >
                  <BetGlyph />
                </button>
                <div className={styles.betValue} aria-live="polite">
                  <strong>{fmt(bet)}</strong>
                  <span>per hand</span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm btn-icon"
                  onClick={() => game.changeBet(1)}
                  disabled={busy || bet === BET_STEPS[BET_STEPS.length - 1]}
                  aria-label="More points per hand"
                >
                  <BetGlyph plus />
                </button>
              </div>
              <button
                ref={(el) => {
                  keys.current.deal = el;
                }}
                type="button"
                className={`btn btn-primary btn-xl ${styles.deal}`}
                onClick={(e) => {
                  byKeys(e, "deal");
                  void game.deal();
                }}
                disabled={!game.canDeal && !busy}
                aria-busy={busy}
                aria-disabled={busy || !game.canDeal}
                aria-keyshortcuts="Space Enter"
                data-testid="bj-deal"
              >
                Deal
              </button>
            </>
          )}
        </div>

        <div className={styles.side} onMouseDown={keepFocus}>
          {/* v0.6: the rules popup, open on its own the first time (components/RulesGate.tsx); the
              table card (house rules and what each bet pays at this stake) keeps its drawer */}
          <RulesGate game="blackjack" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen("rules")}>
            Payouts
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen("fairness")}>
            Fairness
          </button>
          {/* asked for again after a fault: the room gets another try */}
          <ThreeDToggle className="btn btn-ghost btn-sm" disabled={busy} onChange={(on) => on && setStage({ failed: false })} />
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

      {/* a guest's hand shows its result on the table and the plates (pretend, never "again"), and an
          empty seat has none: no tray for either, only for a signed-in player */}
      {signedOut || status === "error" || guest.mode ? null : (
        <RoundResult
          unit="hand"
          net={last ? (last.table.returned ?? 0) - last.table.staked : null}
          balance={!ready ? null : running ? (last?.balance ?? null) : game.purse.balance}
          sp={spHand(last, (running ? last?.sPoints : null) ?? game.purse.sPoints)}
          roundKey={last?.handId}
          running={running}
          againLabel={`Deal again · ${fmt(bet)}`}
          onAgain={broke ? undefined : () => void game.deal()}
          againDisabled={!game.canDeal}
        />
      )}

      <p className={styles.hint}>
        {status === "loading" ? (
          "Setting the table…"
        ) : signedOut || status === "error" ? null : guest.mode && guest.session ? (
          // a guest at the table: the badge, and what pretend points mean, where they bet
          <span data-guest-note>
            <GuestBadge session={guest.session} />{" "}
            {!live && !game.canAfford ? `That's more than your ${fmt(game.serverBalance)} pretend points: lower the bet.` : guestBetNote(guest.session, { running })}
          </span>
        ) : broke ? (
          <NoPointsNote inSeat balance={game.purse.balance} minStake={BET_STEPS[0]} pay={game.pay} />
        ) : ready && !live && !game.canAfford ? (
          <ShortNote what="bet" sp={game.pay.sp} />
        ) : ready && live ? (
          <span data-howto>Keys: H to hit, S to stand, D to double, P to split.</span>
        ) : ready ? (
          <span data-howto>Deal with Space or Enter. Arrow keys change the bet.</span>
        ) : null}
      </p>
    </div>
  );
}

/** what an sPoints hand moved: wins are paid in Points, a push hands its sPoints back */
function spHand(h: HandResponse | null, left: number): SpRound | null {
  if (!h?.sp) return null;
  const played = h.table.hands.filter((x) => x.outcome !== "push");
  return { stake: played.reduce((a, x) => a + x.bet, 0), win: played.reduce((a, x) => a + (x.payout ?? 0), 0), left };
}

const RANK_WORD: Record<string, string> = { A: "ace", T: "10", J: "jack", Q: "queen", K: "king" };
const SUIT_WORD: Record<string, string> = { S: "spades", H: "hearts", D: "diamonds", C: "clubs" };
const cardWords = (c: string | null) => (c ? `${RANK_WORD[c[0]] ?? c[0]} of ${SUIT_WORD[c[1]]}` : "a face-down card");

/** the table in words, for screen readers (the 3D table and the DOM cards are hidden from them in 3D mode) */
function describeTable(t: NonNullable<BlackjackApi["hand"]>["table"]): string {
  const dealer = `Dealer: ${t.dealer.cards.map(cardWords).join(", ")}.`;
  const hands = t.hands.map((h, i) => `${t.hands.length > 1 ? `Hand ${i + 1}` : "You"}: ${h.cards.map(cardWords).join(", ")}, ${sayTotal(h.total, h.soft, h.cards.length)}${h.outcome ? `, ${h.outcome}` : ""}.`);
  return [dealer, ...hands].join(" ");
}

function Slip({ stamp, title, action, stack = false, children }: { stamp: string; title: string; action: ReactNode; stack?: boolean; children: ReactNode }) {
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

function BetGlyph({ plus = false }: { plus?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d={plus ? "M6 12h12M12 6v12" : "M6 12h12"} />
    </svg>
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
