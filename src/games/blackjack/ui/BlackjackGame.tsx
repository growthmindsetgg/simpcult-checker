"use client";

import { sentence } from "@/lib/sentence";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { createPortal } from "react-dom";
import { BET_STEPS } from "../config";
import type { Action } from "../engine";
import { sayTotal } from "../view";
import { useReducedMotion, useTier } from "@/casino/quality";
import { ThreeDToggle } from "@/casino/ThreeDToggle";
import { useDialog } from "@/components/motion";
import { RulesGate } from "@/components/RulesGate";
import { DomTable } from "./DomTable";
import { Fairness, Rules } from "./Drawers";
import { getStage, setStage, subscribeStage } from "./scene";
import { TableLazy } from "./TableLazy";
import { fmt, useBlackjack, type BlackjackApi } from "./useBlackjack";
import styles from "./blackjack.module.css";
import { RoundResult } from "../../shared/RoundResult";
import { GuestBadge, GuestElsewhere, GuestOffer, GuestUsed, guestBetNote } from "../../shared/GuestTrial";
import { NoPointsNote, cantCoverMin } from "../../shared/NoPoints";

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

  // a blackjack: one short zoom punch on the whole view (game-feel, large tier; skipped for reduced motion)
  const stageEl = useRef<HTMLDivElement>(null);
  const bannerKey = game.banner?.key;
  useEffect(() => {
    if (!bannerKey || reduced || !stageEl.current?.animate) return;
    const a = stageEl.current.animate([{ transform: "scale(1)" }, { transform: "scale(1.016)", offset: 0.22 }, { transform: "scale(1)" }], {
      duration: 420,
      easing: "cubic-bezier(0.23, 1, 0.32, 1)",
    });
    return () => a.cancel();
  }, [bannerKey, reduced]);

  return (
    <div className={styles.room} data-mode={wants3D ? "stage" : "dom"} data-testid="bj-room">
      <div className={styles.stage} ref={stageEl}>
        <DomTable covered={wants3D && stage.ready} />
        {tier && (
          <TableLazy
            enabled={wants3D}
            quality={tier.quality === "high" ? "high" : "mid"}
            constrained={tier.constrained}
            reducedMotion={reduced}
            className={styles.canvasWrap}
          />
        )}
      </div>

      <Hud game={game} onOpen={setDrawer} />

      <Sheet open={drawer === "rules"} title="House rules and payouts" onClose={() => setDrawer(null)}>
        <Rules bet={game.bet} />
      </Sheet>
      <Sheet open={drawer === "fairness"} title="Check every hand" onClose={() => setDrawer(null)}>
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

function Hud({ game, onOpen }: { game: BlackjackApi; onOpen: (d: Drawer) => void }) {
  const { status, busy, bet, live, hand, guest } = game;
  // the guest try (games/shared/guest.ts), for a signed-out visitor or one playing as a guest here:
  // used (once this page's own hand has had its moment on screen), or under way in another game
  const guestSide = status === "signedOut" || guest.mode;
  const guestCard =
    guestSide && guest.session && (guest.phase === "locked" || (guest.phase === "settled" && !guest.showing)) ? (
      <GuestUsed session={guest.session} tone="paper" />
    ) : guestSide && guest.session && guest.phase === "playing" && guest.session.round?.game !== "blackjack" ? (
      <GuestElsewhere session={guest.session} tone="paper" />
    ) : null;
  // no seat: signed out (the offer), or a guest whose try is used or elsewhere (its card)
  const signedOut = status === "signedOut" || !!guestCard;
  const ready = status === "ready";
  // signed in with less than the smallest bet, between hands: the reason and the way to the portal, no dead Deal key
  const broke = ready && !signedOut && !guest.mode && !live && !busy && cantCoverMin(game.serverBalance, BET_STEPS[0]);
  const t = hand?.table;
  const enabled: Record<Action, boolean> = {
    hit: game.legal.hit,
    stand: game.legal.stand,
    double: game.canDouble,
    split: game.canSplit,
  };
  const net = game.lastNet;
  const thisHand = live && t ? `${fmt(t.staked)} in` : net === null ? "0" : net > 0 ? `+${fmt(net)}` : net === 0 ? "Push" : `−${fmt(-net)}`;
  const tone = live ? "up" : net === null || net === 0 ? "flat" : net > 0 ? "up" : "down";

  return (
    <div className={styles.hud} data-status={status} data-busy={busy || undefined} data-bj-hud>
      <div className={styles.voiceSlot}>
        {!signedOut && status !== "error" && (
          <p className={styles.voice} role="status" aria-live="polite" data-quiet={!!game.banner || undefined} data-testid="bj-voice">
            {sentence(game.say)}
          </p>
        )}
        {t && (
          <div className={styles.totals} aria-hidden data-quiet={!!game.banner || undefined}>
            <span>
              Dealer <b>{t.phase === "done" ? sayTotal(t.dealer.total, t.dealer.soft, t.dealer.cards.length) : t.dealer.total}</b>
            </span>
            {t.hands.map((h, i) => (
              <span key={i}>
                {t.hands.length > 1 ? `Hand ${i + 1}` : "You"} <b>{sayTotal(h.total, h.soft, h.cards.length)}</b>
                {h.outcome && t.phase === "done" ? ` · ${h.outcome}` : ""}
              </span>
            ))}
          </div>
        )}
        {t && <p className="sr-only">{describeTable(t)}</p>}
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
          <GuestOffer tone="paper" title="Take a seat" what="hand" lead="Sign in to play: hands use SIMP Points you earn by checking in and posting." />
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
              <span className={`t-caps ${styles.engraved}`}>{guest.mode ? "Pretend points" : "Your points"}</span>
              <span className={styles.balance} data-testid="bj-balance">
                {ready ? fmt(game.balance) : "—"}
              </span>
            </div>
            <div className={styles.plaqueCell}>
              <span className={`t-caps ${styles.engraved}`}>This hand</span>
              <span className={styles.thisHand} data-tone={tone} data-testid="bj-net">
                {thisHand}
              </span>
            </div>
          </div>
        )}

        <div className={styles.console}>
          {signedOut || status === "error" || broke ? null : live ? (
            <div className={styles.moves} role="group" aria-label="Your move">
              {MOVES.map((m) => (
                <button
                  key={m.action}
                  type="button"
                  className={`btn ${m.cls} btn-lg ${styles.move}`}
                  onClick={() => void game.move(m.action)}
                  disabled={!enabled[m.action]}
                  aria-keyshortcuts={m.key}
                  data-testid={`bj-${m.action}`}
                >
                  <span>{m.label}</span>
                  <kbd aria-hidden>{m.key}</kbd>
                </button>
              ))}
            </div>
          ) : (
            <>
              <div className={styles.bet} role="group" aria-label="Points per hand">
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
                type="button"
                className={`btn btn-primary btn-xl ${styles.deal}`}
                onClick={() => void game.deal()}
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

        <div className={styles.side}>
          {/* v0.6: the rules popup, open on its own the first time (components/RulesGate.tsx); the
              table card (house rules and what each bet pays at this stake) keeps its drawer */}
          <RulesGate game="blackjack" />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen("rules")}>
            Payouts
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onOpen("fairness")}>
            Fairness
          </button>
          <ThreeDToggle className="btn btn-ghost btn-sm" disabled={busy} />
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

      {/* a guest's one hand: its result is the table, then the locked card (pretend, never "again") */}
      <RoundResult
        unit="hand"
        net={!guest.mode && !live && !busy ? net : null}
        balance={ready ? game.serverBalance : null}
        roundKey={game.lastHand?.handId}
        againLabel={`Deal again · ${fmt(bet)}`}
        onAgain={() => void game.deal()}
        againDisabled={!game.canDeal}
        againLink={broke ? { href: "/portal", label: "Earn points on the portal" } : null}
        idle={signedOut || status === "error" || guest.mode ? "" : undefined}
      />

      <p className={styles.hint}>
        {status === "loading" ? (
          "Setting the table…"
        ) : guest.mode && guest.session && !signedOut ? (
          // a guest at the table: the badge, and what pretend points mean, where they bet
          <span data-guest-note>
            <GuestBadge session={guest.session} />{" "}
            {!live && !game.canAfford ? `That's more than your ${fmt(game.serverBalance)} pretend points: lower the bet.` : guestBetNote()}
          </span>
        ) : broke ? (
          <NoPointsNote balance={game.serverBalance} minStake={BET_STEPS[0]} />
        ) : ready && !live && !game.canAfford ? (
          <>
            Not enough points for this bet. Lower it, or earn more in the{" "}
            <Link href="/portal" className="tap">
              portal
            </Link>
            .
          </>
        ) : ready && live ? (
          <span data-howto>Keys: H to hit, S to stand, D to double, P to split.</span>
        ) : ready ? (
          <span data-howto>Deal with Space or Enter. Arrow keys change the bet.</span>
        ) : signedOut || status === "error" ? null : (
          "Hands use SIMP Points only. Every card is dealt on the server, and you can check it."
        )}
      </p>
    </div>
  );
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
