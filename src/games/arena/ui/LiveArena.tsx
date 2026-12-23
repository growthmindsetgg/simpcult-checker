"use client";
/**
 * The live arena: three live games, each with a shared round every 5 minutes, staggered so one
 * show is on while the other two take bets. A strip of the three games on top (pure clock maths:
 * what's live, what closes when); below it, one game's room: the stage, the lineup, the bets and
 * who's betting, from the server (useLiveArena). Following the action (the default) puts each
 * show on stage as its bell rings (and Chog Fight's ring walks on once the show before has had its
 * result: liveRules.followGame); picking a game stays on it. The clocks run on the server's time
 * (useLiveArena.liveNow); "bets close in" counts to when the page stops taking bets.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { ARENA_GAMES, BET_STEPS, DERBY_V4_ROSTER, TARGET_RTP } from "../config";
import type { Lineup } from "../engine";
import { fighterProfile, runnerProfile, styleLabel } from "../profiles";
import { RulesGate } from "@/components/RulesGate";
import { cornerName, cornerOf } from "@/lib/rules/corners";
import { useRouletteTier } from "@/games/roulette/ui/tier";
import { demoSnapshot } from "./demo";
import { FlatShow } from "./FlatShow";
import { arenaStage } from "./showStore";
import { fmt } from "./useArenaGame";
import { liveNow, useLiveArena } from "./useLiveArena";
import { CANCEL_STOPS_BEFORE_CLOSE_MS, betsCloseAt, cancelWindowAt, followGame, maxPicksFor, winFor } from "./liveRules";
import { Commentary } from "./Commentary";
import { BoostPanel } from "./BoostPanel";
import { BoostOverlay } from "./three/boost/BoostOverlay";
import { ArenaStage, SpeakerIcon, VERBS, buzz, details, useIdleGate, useReducedMotion } from "./ArenaGame";
import { mmss } from "./LiveBanner";
import { FormGuidePanel, cardLine, conditionText, useFormGuide } from "./FormGuide";
import fg from "./form.module.css";
import { LIVE_BETS, LIVE_GAMES, isLiveGame, phaseAt, roundsAt, upcomingLocks, type LiveGame } from "../live/schedule";
import type { LiveBetRecord } from "../live/types";
import { guestChipRefusal, guestResultLine } from "../../shared/guest";
import { GuestBadge, GuestElsewhere, GuestOffer, GuestUsed, guestBetNote } from "../../shared/GuestTrial";
import { NoPointsNote, cantCoverMin } from "../../shared/NoPoints";
import s from "./arena.module.css";

const initials = (name: string) => {
  if (name.startsWith("0x")) return name.slice(2, 4).toUpperCase();
  const [a, b] = name.split(" ");
  return ((a?.[0] ?? "") + (b?.[0] ?? a?.[1] ?? "")).toUpperCase();
};
/** a stable colour per name, for the little avatars */
const hueOf = (name: string) => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
};
const clockTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/* ── full screen (v0.6) ───────────────────────────────────────────────────────────────────────── */

/**
 * "off", "full" (the Fullscreen API) or "theatre": the CSS stand-in where the API can't take an
 * element full screen (Safari on iPhone), a fixed layer over the whole page. Either way the stage,
 * its status bar and the commentary strip fill the screen; Escape (or the same key) leaves.
 */
export type ScreenMode = "off" | "full" | "theatre";
export type StageScreen = { mode: ScreenMode; toggle: () => void };

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => Promise<void> | void };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

/**
 * The full-screen host is the arena's own wrapper, not a room: a room is keyed by game and remounts
 * when "follow the action" moves on, which would throw the browser out of full screen every show.
 * The wrapper stays; the new room's screen renders inside it.
 */
/**
 * position: fixed is only fixed to the screen if no ancestor has a transform, a filter or a transform
 * animation (the page template's fade-in keeps one, filled). The theatre parks those while it's on;
 * the returned function puts them back, bar the fade-in (it has run: letting it go again would replay
 * it on the way out).
 */
function parkAncestors(from: HTMLElement | null): () => void {
  const parked: { el: HTMLElement; css: string }[] = [];
  for (let el = from?.parentElement ?? null; el && el !== document.body; el = el.parentElement) {
    const cs = getComputedStyle(el);
    if (cs.transform !== "none" || cs.animationName !== "none" || cs.filter !== "none" || cs.willChange.includes("transform") || (cs.backdropFilter && cs.backdropFilter !== "none")) {
      parked.push({ el, css: el.style.cssText });
      el.style.animation = "none";
      el.style.transform = "none";
      el.style.filter = "none";
      el.style.willChange = "auto";
      el.style.backdropFilter = "none";
    }
  }
  return () => {
    for (const p of parked) {
      p.el.style.cssText = p.css;
      p.el.style.animation = "none";
    }
  };
}

/** how long a full-screen request may go unanswered before the theatre stands in (ms) */
const FS_PATIENCE_MS = 1200;

function useStageScreen(host: RefObject<HTMLElement | null>): StageScreen {
  const [full, setFull] = useState(false);
  const [theatre, setTheatre] = useState(false);
  useEffect(() => {
    const d = document as FsDoc;
    const sync = () => {
      const on = !!host.current && (d.fullscreenElement ?? d.webkitFullscreenElement ?? null) === host.current;
      setFull(on);
      // a slow grant landing after the theatre took over: the real thing wins
      if (on) setTheatre(false);
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, [host]);
  // theatre: the page under it holds still (no scroll), the bar steps aside (chrome.module.css), Escape leaves
  useEffect(() => {
    if (!theatre) return;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    const y = window.scrollY;
    root.style.overflow = "hidden";
    root.dataset.theatre = "on";
    const unpark = parkAncestors(host.current);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setTheatre(false);
    window.addEventListener("keydown", onKey);
    return () => {
      unpark();
      root.style.overflow = overflow;
      delete root.dataset.theatre;
      window.removeEventListener("keydown", onKey);
      window.scrollTo({ top: y, behavior: "instant" });
    };
  }, [theatre, host]);
  const toggle = useCallback(() => {
    const d = document as FsDoc;
    if (theatre) return setTheatre(false);
    if (full) {
      void Promise.resolve((d.exitFullscreen ?? d.webkitExitFullscreen)?.call(d)).catch(() => {});
      return;
    }
    const el = host.current as FsEl | null;
    if (!el) return;
    const can = d.fullscreenEnabled || d.webkitFullscreenEnabled;
    const req = el.requestFullscreen ? () => el.requestFullscreen({ navigationUI: "hide" }) : el.webkitRequestFullscreen ? () => el.webkitRequestFullscreen!() : null;
    if (!can || !req) return setTheatre(true);
    // called in the tap itself (Safari wants the gesture); refused (a browser setting, an iframe
    // without allowfullscreen) or left hanging (some embedded web views never answer): the theatre
    // instead, after FS_PATIENCE_MS at most
    let answered = false;
    try {
      void Promise.resolve(req()).then(
        () => (answered = true),
        () => {
          answered = true;
          setTheatre(true);
        },
      );
    } catch {
      return setTheatre(true);
    }
    window.setTimeout(() => {
      if (!answered && !(d.fullscreenElement ?? d.webkitFullscreenElement)) setTheatre(true);
    }, FS_PATIENCE_MS);
  }, [full, theatre, host]);
  return { mode: full ? "full" : theatre ? "theatre" : "off", toggle };
}

export function LiveArena() {
  const [now, setNow] = useState(0);
  /** null: follow the action (whichever show is on); else the game the viewer picked */
  const [chosen, setChosen] = useState<LiveGame | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const screen = useStageScreen(host);
  useEffect(() => {
    const tick = () => setNow(liveNow());
    const id = window.setInterval(tick, 1000);
    // a link to one game (/games/live?game=moncock-fight) opens on it
    const q = new URLSearchParams(window.location.search).get("game");
    void Promise.resolve().then(() => {
      if (isLiveGame(q)) setChosen(q);
      tick();
    });
    return () => window.clearInterval(id);
  }, []);
  const game = chosen ?? (now ? followGame(now) : null);
  /**
   * The rules popup opens on its own (the first time a game is seen in this browser) only for the
   * room the viewer came for: the first one this page shows, or one they picked. "Follow the
   * action" moving to the next show never pops it up mid-bet; that room's Rules key still opens it.
   */
  const [arrived, setArrived] = useState<LiveGame | null>(null);
  if (game && arrived === null) setArrived(game);
  const autoRules = !!game && (chosen !== null || game === arrived) && screen.mode === "off";
  /** set by "bet on X now": that room scrolls its picks into view once its lineup is in */
  const [focus, setFocus] = useState<LiveGame | null>(null);
  const pick = (g: LiveGame | null, focusPicks = false) => {
    setFocus(focusPicks ? g : null);
    setChosen(g);
    // the address follows the pick (a reload or a shared link opens the same game); ?demo=1 stays
    const q = new URLSearchParams(window.location.search);
    if (g) q.set("game", g);
    else q.delete("game");
    const qs = q.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  };
  return (
    <div className={s.wrap} ref={host} data-screen={screen.mode === "off" ? undefined : screen.mode}>
      <LiveTabs now={now} game={game} follow={chosen === null} onPick={(g) => pick(g)} onFollow={() => pick(null)} />
      {game ? (
        <LiveRoom key={game} game={game} onPick={(g) => pick(g, true)} focusPicks={focus === game} onFocused={() => setFocus(null)} screen={screen} autoRules={autoRules} />
      ) : (
        <div className={s.stage} aria-busy="true" />
      )}
    </div>
  );
}

/** the full-screen key on the stage: enter, and leave (Escape works too) */
function ScreenKey({ screen }: { screen: StageScreen }) {
  const on = screen.mode !== "off";
  return (
    <button type="button" className={`btn btn-ghost btn-sm ${s.screenKey}`} onClick={screen.toggle} aria-pressed={on} aria-label={on ? "leave full screen (Esc)" : "watch full screen"} title={on ? "Leave full screen (Esc)" : "Full screen"}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {on ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
      </svg>
    </button>
  );
}

/** the three live games at a glance: which is on, which close when; a tap opens one */
function LiveTabs({ now, game, follow, onPick, onFollow }: { now: number; game: LiveGame | null; follow: boolean; onPick: (g: LiveGame) => void; onFollow: () => void }) {
  const rounds = now ? roundsAt(now) : [];
  return (
    <nav className={s.liveTabs} aria-label="Live games">
      <button type="button" className={s.followBtn} aria-pressed={follow} onClick={onFollow} title="Put each show on stage as it starts">
        <span className={s.liveDot} aria-hidden /> {follow ? "following the action" : "follow the action"}
      </button>
      <div className={s.tabRow} role="tablist">
        {LIVE_GAMES.map((g) => {
          const r = rounds.find((x) => x.game === g);
          const ph = r ? phaseAt(r, now) : "betting";
          // counts to when the page stops taking bets (a few seconds before the off), like the room's clock
          const close = r ? betsCloseAt(r) - now : 0;
          const label = !r
            ? "…"
            : ph === "showing"
              ? "live now"
              : ph === "betting"
                ? close > 0
                  ? `bets close in ${mmss(close)}`
                  : "starting…"
                : `next round opens in ${mmss(r.closeAt - now)}`;
          return (
            <button key={g} type="button" role="tab" aria-selected={game === g} className={s.tab} data-phase={ph} onClick={() => onPick(g)}>
              <span className={s.tabName}>{ARENA_GAMES[g].name}</span>
              <span className={s.tabState}>
                {ph === "showing" ? <span className={s.liveDot} aria-hidden /> : null}
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

function LiveRoom({
  game,
  onPick,
  focusPicks,
  onFocused,
  screen,
  autoRules,
}: {
  game: LiveGame;
  onPick: (g: LiveGame) => void;
  focusPicks: boolean;
  onFocused: () => void;
  screen: StageScreen;
  autoRules: boolean;
}) {
  const reduced = useReducedMotion();
  const tier = useRouletteTier();
  const g = useLiveArena(game);
  const demo = useSyncExternalStore(demoSnapshot.subscribe, demoSnapshot.get, demoSnapshot.server);
  const open3d = useIdleGate(!!tier);
  const ready3d = useSyncExternalStore(arenaStage.subscribe, () => arenaStage.ready, () => false);
  const stageEl = useRef<HTMLDivElement>(null);
  const betEl = useRef<HTMLDivElement>(null);

  const cfg = ARENA_GAMES[game];
  const verbs = VERBS[game];
  const fight = cfg.kind === "fight";
  const lineup = g.pub?.lineup ?? null;
  /** "RED · Spike" in a fight, the plain name in a race (lib/rules/corners.ts) */
  const who = (i: number) => cornerName(i, lineup?.entrants[i]?.name ?? `#${i + 1}`, fight);
  const info = useMemo(() => (lineup ? details(game, lineup, []) : null), [game, lineup]);
  // the form guide: fetched for every round (one CDN-shared request, no storage), shown in full on demand
  const form = useFormGuide(game, g.slot?.slot ?? null);
  // arrived from "bet on X now": once the lineup is in, bring its picks into view
  const haveLineup = !!lineup;
  useEffect(() => {
    if (!haveLineup || !focusPicks) return;
    betEl.current?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    onFocused();
  }, [haveLineup, focusPicks, onFocused, reduced]);
  const [showForm, setShowForm] = useState(false);
  /**
   * The choice screen (v0.6): while the round takes bets, every card shows its details (rating,
   * condition, record, style and specialty, recent results, who's backing it). Once the show is on
   * (and while its result is up) the cards fold to the numbers only (name, corner, price, chance,
   * your stake); "show details" opens them again.
   */
  const compact = g.phase !== "betting";
  const [details_, setDetails] = useState(false);
  const detailed = !compact || details_;
  // "bets close in" counts to when the page stops taking bets (liveRules.betsCloseAt), not to the off
  const closesIn = g.slot ? betsCloseAt(g.slot) - g.now : 0;
  // signed in, or a guest whose one round is this one (or not started yet): games/shared/guest.ts
  const canBet = g.phase === "betting" && closesIn > 0 && (g.signedIn === true || g.guest.canPlay);
  const gs = g.guest.on ? g.guest.session : null;
  const winner = g.phase === "result" && g.reveal ? g.reveal.winner : -1;
  // your result: every stake settled (or refunded) adds up
  const settled = g.myPicks.length > 0 && g.myPicks.every((p) => p.done);
  const myStake = g.myPicks.reduce((a, p) => a + p.stake, 0);
  const myWin = g.myPicks.reduce((a, p) => a + p.win, 0);
  const myResult = g.phase === "result" && settled ? { stake: myStake, win: myWin, refunded: g.myPicks.every((p) => p.refunded) } : null;
  /** your boosts on this round, once settled (rounds whose boosts pay back) */
  const myBoost = g.myPicks.reduce((a, p) => ({ spent: a.spent + p.boost.spent, back: a.back + p.boost.back, saved: a.saved || p.saved }), { spent: 0, back: 0, saved: false });
  const why = canBet ? g.limitFor(g.pick, g.stake) : null;
  /** the stakes you already have on the card you're choosing (a win pays each on its own) */
  const onChosen = g.pick >= 0 ? g.stakesOn(g.pick) : [];
  const have = onChosen.reduce((a, x) => a + x, 0);
  const field = lineup?.entrants.length ?? 0;
  const balance = g.mine?.balance ?? null;
  // signed in (not a guest) with less than the smallest stake and nothing on this round yet: no chips,
  // just why and the way to the portal (games/shared/NoPoints.tsx)
  const broke = canBet && g.signedIn === true && !g.guest.on && g.myPicks.length === 0 && cantCoverMin(balance, BET_STEPS[0]);
  // the stake is more than you have: the button can't go, so say why
  const short = canBet && !broke && g.pick >= 0 && balance !== null && balance < g.stake ? `you have ${fmt(balance)} ${gs ? "pretend " : ""}points, not enough for a ${fmt(g.stake)} stake. pick a smaller one.` : null;
  // a guest: chips over the pretend points left are off, and say why
  const chipOff = (b: number) => (gs ? guestChipRefusal(gs, b) : null);
  const offChips = gs ? BET_STEPS.filter((b) => chipOff(b) !== null) : [];
  const fits = BET_STEPS.filter((b) => chipOff(b) === null);
  const chipNote = offChips.length
    ? `${chipOff(offChips[0])}: ${fits.length ? `chips over ${fmt(fits[fits.length - 1])} are off.` : "no chip fits."} `
    : "";
  const chipNoteId = `guest-chips-${game}`;
  // a stake placed now: can it still get a cancel button? (none in the last few seconds of betting)
  const cancelFor = g.slot ? cancelWindowAt(g.slot.lockAt, g.now) : 0;
  const cancelNote =
    cancelFor >= LIVE_BETS.cancelMs
      ? `cancel within ${LIVE_BETS.cancelMs / 1000} s (not in the last ${CANCEL_STOPS_BEFORE_CLOSE_MS / 1000} s)`
      : cancelFor > 0
        ? `cancel within ${Math.ceil(cancelFor / 1000)} s`
        : `too late to cancel: cancels end ${CANCEL_STOPS_BEFORE_CLOSE_MS / 1000} s before bets close`;

  // another game still taking bets (with time to pick), closing soonest: one tap away while this one runs
  const elsewhere = g.now
    ? roundsAt(g.now)
        .filter((r) => r.game !== game && g.now < betsCloseAt(r) - 10_000)
        .sort((a, b) => a.lockAt - b.lockAt)[0]
    : undefined;
  // the next show on stage (any game), for the line under a finished round
  const next = g.now ? upcomingLocks(g.now, 1)[0] : null;
  const status = !g.slot
    ? "tuning in…"
    : g.phase === "betting"
      ? closesIn > 0
        ? `bets close in ${mmss(closesIn)}`
        : "bets closed · starting…"
      : g.phase === "showing"
        ? "live now · bets are closed"
        : next
          ? `over · next on stage: ${ARENA_GAMES[next.game].name} in ${mmss(next.lockAt - g.now)}`
          : "over";

  return (
    <>
      <header className={s.head}>
        <div>
          <p className={s.kicker}>
            <span className={s.liveDot} aria-hidden /> simp arena · live
          </p>
          <h1 className={s.title}>{g.slot ? cfg.name : "Live arena"}</h1>
        </div>
        <div className={s.headEnd}>
          {/* v0.6: this game's rules and guidelines, open on its own the first time (components/RulesGate.tsx) */}
          <RulesGate game={game} auto={autoRules} triggerClassName={`btn btn-ghost btn-sm ${s.rulesKey}`} />
          <div className={s.balance}>
            {gs ? <GuestBadge session={gs} /> : <span>{demo ? "demo · pretend points" : "points"}</span>}
            <strong>{g.mine ? fmt(g.mine.balance) : g.signedIn === false ? "—" : "…"}</strong>
          </div>
        </div>
      </header>

      {/* the screen: what full screen keeps (the clock, the stage, the commentary) */}
      <div className={s.screen}>
      <div className={s.liveBar} role="status" aria-live="polite">
        <strong>{status}</strong>
        <span>{g.bettors.count} betting</span>
      </div>

      <div className={s.stage} data-kind={cfg.kind} ref={stageEl}>
        <div className={s.poster} data-hidden={ready3d ? "1" : undefined} aria-hidden={ready3d || undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a still pre-encoded at its final size */}
          <img className={s.still} src={`/games/${game}/stage.webp`} alt="" width={1600} height={800} fetchPriority="high" decoding="async" data-dim={lineup ? "1" : undefined} />
          <FlatShow />
        </div>
        <button type="button" className={`btn btn-ghost btn-sm ${s.mute}`} onClick={g.toggleMute} aria-pressed={g.muted} aria-label={g.muted ? "turn sound on" : "mute sound"}>
          <SpeakerIcon muted={g.muted} />
        </button>
        <ScreenKey screen={screen} />
        {/* the corners on the stage, as on the cards: red left, blue right (the 3D rings put side 0 on the left) */}
        {fight && lineup ? (
          <div className={s.cornerHud} aria-hidden>
            {lineup.entrants.slice(0, 2).map((e, i) => (
              <span key={e.id} data-corner={i} data-mine={g.backing.has(i) || undefined}>
                <b>{cornerOf(i)?.short}</b> <span className={s.hudName}>{e.name}</span> <em>×{e.multiplier.toFixed(2)}</em>
              </span>
            ))}
          </div>
        ) : null}
        {tier && open3d && g.slot && <ArenaStage game={game} quality={tier.quality} constrained={tier.constrained} reducedMotion={reduced} className={s.canvas} />}
        {/* v0.6 power boost: the banner on the stage for everyone watching (nothing for the Derby) */}
        <BoostOverlay game={game} />
      </div>
      {/* the live call (Chog Fight's ring walks and fight, the Derby): renders nothing for other games */}
      <Commentary game={game} />
      </div>

      {g.phase === "result" && g.reveal && lineup ? (
        <div className={s.liveResult} data-won={myResult && myResult.win > 0 && !myResult.refunded ? "1" : undefined}>
          <p>
            <strong>{who(g.reveal.winner)}</strong> {cfg.kind === "race" ? "crossed first" : "took it"}.
          </p>
          {myResult ? (
            <p>
              {gs?.round
                ? guestResultLine(gs.round)
                : myResult.refunded
                ? `your ${fmt(myResult.stake)} came back (round re-check).`
                : myResult.win > 0
                  ? `${verbs.won}: ${fmt(myResult.win)} back on ${fmt(myResult.stake)} staked (${myResult.win - myResult.stake >= 0 ? "+" : "−"}${fmt(Math.abs(myResult.win - myResult.stake))}).`
                  : `${verbs.lost}: −${fmt(myResult.stake)}.`}
            </p>
          ) : g.myPicks.length ? (
            <p>settling your bets…</p>
          ) : null}
          {myResult && myBoost.spent > 0 ? (
            <p>
              {myBoost.saved
                ? `second chance! your boost came in: paid as a win, and ${fmt(myBoost.back)} boost points are back.`
                : myBoost.back > 0
                  ? `boost refunded: +${fmt(myBoost.back)}.`
                  : `boost spent: −${fmt(myBoost.spent)}.`}
            </p>
          ) : null}
          {g.pub?.results && g.pub.results.some((p) => p.win > 0) ? (
            <ul className={s.payouts}>
              {g.pub.results
                .filter((p) => p.win > 0)
                .slice(0, 5)
                .map((p, i) => (
                  <li key={`${p.name}-${i}`}>
                    <span>{p.name}</span>
                    <span>+{fmt(p.win)}</span>
                  </li>
                ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className={s.livePanels}>
        <div className={s.panel} ref={betEl} style={{ scrollMarginTop: 84 }}>
          <div className={s.lineupHead}>
            <h2>{!compact ? (fight ? "back a corner" : verbs.pick) : g.phase === "showing" ? "live now · the numbers" : "the numbers"}</h2>
            <button type="button" className={fg.toggle} aria-expanded={showForm} aria-controls="form-guide" onClick={() => setShowForm((v) => !v)}>
              {showForm ? "hide the form guide" : fight ? "form guide · tale of the tape" : "form guide · full form table"}
            </button>
            <span className={s.hint}>
              {compact
                ? `odds fixed before betting · paid in whole points, rounded down`
                : `everyone bets on this same ${cfg.playUnit} · odds fixed before betting · every pick returns ${Math.round(TARGET_RTP * 1000) / 10}% (paid in whole points, rounded down)`}
            </span>
          </div>
          <div className={s.lineup} data-kind={cfg.kind} data-compact={compact && !details_ ? "1" : undefined} role="radiogroup" aria-label={fight ? "Corners: red or blue" : "Runners"}>
            {(lineup?.entrants ?? []).map((e, i) => {
              const chance = lineup ? Math.round((e.weight / lineup.total) * 1000) / 10 : 0;
              const d = info?.[i];
              const backs = g.bettors.list.filter((b) => b.pick === i);
              const backed = backs.reduce((a, b) => a + b.stake, 0);
              const mineOn = g.myPicks.find((p) => p.pick === i);
              // the card being chosen: only while you can still bet (after the lock, your bets show as backed)
              const chosen = canBet && g.pick === i;
              // a v4 Derby runner carries its condition (`form`) and style; its rating is the v4 stable's
              const rating = e.form !== undefined ? (DERBY_V4_ROSTER.find((c) => c.id === e.id)?.rating ?? d?.rating ?? 0) : (d?.rating ?? 0);
              const cond = e.form ?? (d ? e.weight / (d.rating * 10) : 1);
              const entry = form.guide?.entries.find((x) => x.id === e.id);
              const fl = cardLine(entry, cfg.kind === "race");
              const corner = fight ? cornerOf(i) : null;
              // who it is beyond the numbers: a Chog fighter's profile and its specialty (from Chog v6 the
              // form guide carries it, config.CHOG_SPECIALTY: it shapes the show, never the odds; before
              // v6 the profile's signature strength, called that), a Derby runner's way of racing. Moncock
              // has no profiles, so nothing is claimed for it
              const prof = fight ? fighterProfile(e.id) : null;
              const runner = fight ? null : runnerProfile(e.id);
              const special = fl?.spec ? { k: "specialty", v: fl.spec, title: fl.specLine } : prof ? { k: "best at", v: prof.strengths[0], title: undefined } : null;
              const last = entry?.last.slice(0, 5) ?? [];
              return (
                <button
                  key={e.id}
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  className={s.entrant}
                  data-corner={corner ? i : undefined}
                  data-picked={chosen ? "1" : undefined}
                  data-backed={mineOn ? "1" : undefined}
                  data-won={winner === i ? "1" : undefined}
                  disabled={!canBet}
                  onClick={() => {
                    if (g.pick !== i) buzz();
                    g.setPick(g.pick === i ? -1 : i);
                  }}
                >
                  {corner ? <span className={s.cornerTag}>{corner.name}</span> : null}
                  <span
                    className={s.swatch}
                    style={{
                      background: fight
                        ? `radial-gradient(circle at 35% 30%, #fff6, ${e.colors.accent} 38%, color-mix(in oklab, ${e.colors.accent} 55%, ${e.colors.body}) 80%)`
                        : `radial-gradient(circle at 35% 30%, ${e.colors.accent}, ${e.colors.body} 72%)`,
                    }}
                    aria-hidden
                  >
                    {cfg.kind === "race" ? <span className={s.laneNo}>{i + 1}</span> : null}
                  </span>
                  <span className={s.entrantName}>{e.name}</span>
                  <span className={s.odds}>×{e.multiplier.toFixed(2)}</span>
                  {detailed && d ? (
                    <span className={s.more}>
                      <span className={s.meta}>
                        <span>rating {rating}</span>
                        <span className={s.form} data-form={cond >= 1.05 ? "hot" : cond <= 0.95 ? "cold" : "steady"}>
                          {conditionText(cond)}
                        </span>
                        {fl ? <span>{fl.rec}</span> : null}
                        {fl ? (
                          <span className={fg.cardRest} data-rest={fl.state}>
                            {fl.rest}
                          </span>
                        ) : null}
                        <span>{styleLabel(e.id, e.style) ?? d.style}</span>
                      </span>
                      {prof ? (
                        <span className={s.special}>
                          <span>
                            &ldquo;{prof.nickname}&rdquo; · {prof.type} · {prof.stance}
                          </span>
                          {special ? (
                            <span title={special.title}>
                              <b>{special.k}:</b> {special.v}
                            </span>
                          ) : null}
                        </span>
                      ) : runner ? (
                        <span className={s.special}>
                          <span>{runner.races}</span>
                        </span>
                      ) : null}
                      {last.length ? (
                        <span className={s.lastRow}>
                          <span>last {last.length}</span>
                          {last.map((r) => {
                            const won = r.place === 1;
                            return (
                              <i key={r.slot} data-won={won || undefined} title={fight ? `${won ? "beat" : "lost to"} ${r.vs ?? "…"}${r.how ? ` · ${r.how}` : ""}` : `${r.place} of ${r.of}`}>
                                {fight ? (won ? "W" : "L") : r.place}
                              </i>
                            );
                          })}
                        </span>
                      ) : null}
                      {backs.length ? (
                        <span className={s.backers}>
                          {backs.length} backing · {fmt(backed)} pts
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  <span className={s.meter} style={{ ["--p" as string]: `${Math.min(100, chance)}%` }}>
                    <i aria-hidden />
                    {chance}%
                  </span>
                  {mineOn ? <span className={s.yourStake}>you: {fmt(mineOn.stake)}</span> : null}
                  {chosen ? (
                    <span className={s.pickBadge} aria-hidden>
                      ✓
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {compact && lineup ? (
            // the details folded away while the show is on: one tap brings them back
            <button type="button" className={s.detailsKey} aria-expanded={details_} onClick={() => setDetails((v) => !v)}>
              {details_ ? "hide the details" : fight ? "show fighter details" : "show runner details"}
            </button>
          ) : null}
          {showForm && lineup ? (
            <div id="form-guide">
              <FormGuidePanel guide={form.guide} failed={form.failed} retry={form.retry} lineup={lineup} kind={cfg.kind} />
            </div>
          ) : null}

          {g.myBets.length ? <MyBets g={g} lineup={lineup} fight={fight} /> : null}

          {gs && g.guest.phase === "locked" ? (
            // the guest try is used: what it did (pretend) and the way to keep playing; no betting
            <GuestUsed session={gs} tone="night" />
          ) : gs && g.guest.elsewhere && gs.round ? (
            <GuestElsewhere session={gs} tone="night" onGo={isLiveGame(gs.round.game) && gs.round.game !== game ? () => onPick(gs.round!.game as LiveGame) : undefined} />
          ) : g.signedIn === false && !g.guest.on ? (
            <GuestOffer tone="night" title="Bet on this round" what="round" lead="Watch along, or sign in with your wallet to bet your SIMP Points." />
          ) : broke ? (
            <p className={s.line} role="status">
              <NoPointsNote balance={balance ?? 0} minStake={BET_STEPS[0]} linkClass="link tap" />
            </p>
          ) : canBet ? (
            <div className={s.controls}>
              <div className={s.stakes} role="radiogroup" aria-label="Stake">
                {BET_STEPS.map((b) => {
                  const off = chipOff(b);
                  return (
                    <button
                      key={b}
                      type="button"
                      role="radio"
                      aria-checked={g.stake === b}
                      className={s.stakeBtn}
                      data-on={g.stake === b ? "1" : undefined}
                      disabled={!!off}
                      title={off ?? undefined}
                      aria-describedby={off ? chipNoteId : undefined}
                      onClick={() => g.setStake(b)}
                    >
                      {fmt(b)}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className={`btn btn-primary btn-lg ${s.betKey}`}
                data-corner={fight && g.pick >= 0 ? g.pick : undefined}
                disabled={g.pick < 0 || g.placing || !!why || (balance ?? 0) < g.stake}
                onClick={() => void g.bet()}
              >
                {g.placing
                  ? "placing…"
                  : g.pick < 0
                    ? g.myPicks.length
                      ? "tap a card to add or back another"
                      : fight
                        ? "pick red or blue"
                        : verbs.pick
                    : `${have ? "Add" : "Bet"} ${fmt(g.stake)} ${have ? "to" : "on"} ${who(g.pick)}`}
              </button>
            </div>
          ) : g.phase === "betting" ? (
            <p className={s.line}>{closesIn > 0 ? "getting your points…" : `bets are closed · the ${cfg.playUnit} starts in ${g.slot ? mmss(g.slot.lockAt - g.now) : "…"}`}</p>
          ) : (
            <p className={s.line}>
              no more bets on this one. the next {cfg.name} opens in {g.slot ? mmss(g.slot.closeAt - g.now) : "…"}.{" "}
              {elsewhere ? (
                <button type="button" className={s.jump} onClick={() => onPick(elsewhere.game)}>
                  bet on {ARENA_GAMES[elsewhere.game].name} now · closes in {mmss(betsCloseAt(elsewhere) - g.now)} →
                </button>
              ) : null}
            </p>
          )}
          {/* v0.6 power boost: bettors can power up a fighter during the show (visual only, never the result) */}
          <BoostPanel view={g.boostView} boosting={g.boosting} message={g.boostMessage} onBoost={g.boost} demo={demo} />
          {/* why the button can't go comes first (a tap clears an old message), then the last message, then what a win pays */}
          {canBet && !broke && (why || short) ? (
            <p className={s.line} role="status">
              {why ?? short}
            </p>
          ) : g.message ? (
            <p className={s.line} role="status">
              {g.message}
            </p>
          ) : canBet && g.pick >= 0 && lineup ? (
            <p className={s.line}>
              {gs ? "a win would pay" : "a win pays"} {fmt(winFor(lineup, g.pick, [...onChosen, g.stake], g.slot?.lockAt))}
              {have ? ` on your ${fmt(have + g.stake)}` : ""}
              {gs ? " pretend points, not kept" : ""}. back up to {maxPicksFor(field)} · add until bets close · {cancelNote}.
            </p>
          ) : null}
          {/* a guest, where they bet: what pretend points mean, and why some chips are off */}
          {canBet && gs ? (
            <p className={s.small} id={chipNoteId} aria-live="polite">
              {chipNote}
              {guestBetNote()}
            </p>
          ) : null}

          <details className={s.fold}>
            <summary>Fairness {g.verification === "ok" ? "· this round verified ✓" : g.verification === "fail" ? "· check failed" : ""}</summary>
            <dl className={s.fair}>
              <dt>server seed hash (fixed when the round opened)</dt>
              <dd className={s.mono}>{g.pub?.serverSeedHash ?? "…"}</dd>
              <dt>client seed · nonce</dt>
              <dd className={s.mono}>{g.reveal ? `${g.reveal.clientSeed} · ${g.reveal.nonce}` : g.slot ? `live-${g.slot.game}-${g.slot.slot} · ${g.slot.slot}` : "…"}</dd>
              <dt>server seed</dt>
              <dd className={s.mono}>{g.reveal?.serverSeed ?? "revealed when betting closes"}</dd>
              {g.pub?.boostSeal ? (
                <>
                  <dt>boost seed hash · boost seed (the second chance)</dt>
                  <dd className={s.mono}>
                    {g.pub.boostSeal.hash} · {g.pub.boostSeal.seed ?? "revealed after the show"}
                  </dd>
                </>
              ) : null}
            </dl>
            <p className={s.small}>
              Everyone watches the same round. Its lineup and odds come from the hash above, published before the first bet; the seed is revealed when betting closes and this page re-checks
              the lineup, the winner and the show in your browser. Some names in the room are the house&apos;s regulars, betting house points: your points only ever move with your own bets.
            </p>
          </details>
        </div>

        <aside className={s.panel} aria-label="Who's betting">
          <div className={s.lineupHead}>
            <h2>{g.bettors.count} in the room</h2>
            <span className={s.hint}>newest bets first</span>
          </div>
          {g.bettors.list.length === 0 ? (
            <p className={s.small}>nobody yet. be first.</p>
          ) : (
            <ul className={s.bettors}>
              {g.bettors.list.slice(0, 10).map((b, i) => (
                <li key={`${b.name}-${b.at}-${i}`} className={s.bettor}>
                  <span className={s.avatar} style={{ ["--h" as string]: hueOf(b.name) }} aria-hidden>
                    {initials(b.name)}
                  </span>
                  <span className={s.bettorName}>{b.name}</span>
                  <span data-corner={fight && b.pick < 2 ? b.pick : undefined} className={s.bettorPick}>
                    {fmt(b.stake)} on {who(b.pick)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {g.pub ? (
            <>
              <h3 className={s.subhead}>coming up</h3>
              <ul className={s.upcoming}>
                {(g.now ? upcomingLocks(g.now, 4) : g.pub.upcoming).map((u) => (
                  <li key={`${u.game}-${u.slot}`}>
                    <span>{ARENA_GAMES[u.game].name}</span>
                    <span title={clockTime(u.lockAt)}>starts in {mmss(u.lockAt - g.now)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {/* the round before: not while this round's own result is up */}
          {g.pub?.previous && winner < 0 ? (
            <p className={s.small}>
              last {cfg.name}: {cornerName(g.pub.previous.winner, g.pub.previous.lineup.entrants[g.pub.previous.winner]?.name ?? "", fight)} won.
            </p>
          ) : null}
        </aside>
      </div>
    </>
  );
}

const STATUS: Record<LiveBetRecord["status"], string> = {
  placing: "confirming…",
  placed: "placed ✓",
  void: "not taken",
  cancelling: "cancelling…",
  cancelled: "cancelled · refunded",
  settled: "settled",
  refunded: "refunded",
};

/** your bets on this round: each stake, its state, and its cancel button for the first 5 s */
function MyBets({ g, lineup, fight }: { g: ReturnType<typeof useLiveArena>; lineup: Lineup | null; fight: boolean }) {
  const who = (i: number) => cornerName(i, lineup?.entrants[i]?.name ?? `#${i + 1}`, fight);
  const live = g.myPicks.filter((p) => !p.done);
  // while betting: how many of the picks you can make (never more than the field); after: how many you made
  const made = g.myPicks.length;
  const picks = g.phase === "betting" ? `${g.backing.size}/${maxPicksFor(lineup?.entrants.length ?? 0)} picks` : `${made} ${made === 1 ? "pick" : "picks"}`;
  return (
    <div className={s.myBets} aria-label="Your bets">
      <div className={s.myBetsHead}>
        <h3 className={s.subhead}>your bets</h3>
        <span className={s.hint}>
          {picks}
          {live.length && lineup ? ` · a win pays ${live.map((p) => `${fmt(winFor(lineup, p.pick, g.stakesOn(p.pick), g.slot?.lockAt))} (${who(p.pick)})`).join(" or ")}` : ""}
        </span>
      </div>
      <ul className={s.myBetList}>
        {g.myBets.map((b) => {
          const left = g.cancelLeft(b);
          const name = who(b.pick);
          const result = b.status === "settled" ? ((b.win ?? 0) > 0 ? `${b.saved ? "second chance" : "won"} +${fmt(b.win!)}` : "lost") : STATUS[b.status];
          return (
            <li key={b.req ?? `${b.n}`} className={s.myBet} data-status={b.status} data-won={b.status === "settled" && (b.win ?? 0) > 0 ? "1" : undefined}>
              <span className={s.myBetWhat} data-corner={fight && b.pick < 2 ? b.pick : undefined}>
                <strong>{fmt(b.stake)}</strong> on {name}
              </span>
              <span className={s.myBetState}>{result}</span>
              {left > 0 ? (
                <button
                  type="button"
                  className={s.cancelBtn}
                  disabled={g.cancelling !== null}
                  onClick={() => void g.cancel(b)}
                  style={{ ["--left" as string]: `${(left / LIVE_BETS.cancelMs) * 100}%` }}
                  aria-label={`cancel your ${fmt(b.stake)} on ${name}, ${Math.ceil(left / 1000)} seconds left`}
                >
                  {g.cancelling === b.n ? "cancelling…" : `cancel bet · ${Math.ceil(left / 1000)}s`}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
