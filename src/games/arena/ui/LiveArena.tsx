"use client";
/**
 * The live arena: three live games, each with a shared round every cycle (schedule.ts), staggered so one
 * show is on while the other two take bets. A strip of the three games on top (pure clock maths:
 * what's live, what closes when); below it, one game's room: the stage, the lineup, the bets and
 * who's betting, from the server (useLiveArena). Following the action (the default) puts each
 * show on stage as its bell rings (and Chog Fight's ring walks on once the show before has had its
 * result: liveRules.followGame); picking a game stays on it. The clocks run on the server's time
 * (useLiveArena.liveNow); "bets close in" counts to when the page stops taking bets.
 */
import { sentence } from "@/lib/sentence";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ARENA_GAMES, BET_STEPS, DERBY_V4_ROSTER } from "../config";
import type { Lineup } from "../engine";
import { fighterProfile, runnerProfile, styleLabel } from "../profiles";
import { RulesGate } from "@/components/RulesGate";
import { cornerName, cornerOf } from "@/lib/rules/corners";
import { useRouletteTier } from "@/games/roulette/ui/tier";
import { demoSnapshot } from "./demo";
import { FlatShow } from "./FlatShow";
import { StageGuard } from "./StageGuard";
import { arenaStage } from "./showStore";
import { fmt } from "./useArenaGame";
import { liveNow, useLiveArena } from "./useLiveArena";
import { CANCEL_STOPS_BEFORE_CLOSE_MS, betsCloseAt, cancelWindowAt, followGame, liveElsewhere, maxPicksFor, openElsewhere, resultLine, signedPoints, winFor } from "./liveRules";
import { Commentary } from "./Commentary";
import { BoostPanel } from "./BoostPanel";
import { BoostOverlay } from "./three/boost/BoostOverlay";
import { ArenaStage, SpeakerIcon, VERBS, buzz, details, useIdleGate, useReducedMotion } from "./ArenaGame";
import { mmss } from "./LiveBanner";
import { FormGuidePanel, cardLine, conditionText, useFormGuide } from "./FormGuide";
import fg from "./form.module.css";
import { LIVE_BETS, LIVE_GAMES, isLiveGame, phaseAt, roundsAt, upcomingLocks, type LiveGame, type SlotInfo } from "../live/schedule";
import type { LiveBetRecord } from "../live/types";
import { nameTitle, type PublicName } from "@/lib/points/names";
import { guestChipRefusal, guestResultLine } from "../../shared/guest";
import { GuestBadge, GuestOffer, GuestUsed, guestBetNote } from "../../shared/GuestTrial";
import { NoPointsNote, cantCoverMin } from "../../shared/NoPoints";
import { PayWithLabel } from "../../shared/PayWith";
import { unitOf } from "../../shared/purse";
import s from "./arena.module.css";

/** comes with the 3D stage: it reads the fight through the stage's own modules */
const FightBars = dynamic(() => import("./FightBars").then((m) => m.FightBars), { ssr: false });

const initials = (name: string) => {
  if (name.startsWith("0x")) return name.slice(2, 4).toUpperCase();
  const [a, b] = name.split(" ");
  return ((a?.[0] ?? "") + (b?.[0] ?? a?.[1] ?? "")).toUpperCase();
};
/** a stable colour per name, for the little avatars */
/** a player as everyone sees them: the @name they linked, else the short wallet address */
const Who = ({ name, user }: { name: string; user?: PublicName }) => (user ? <span title={nameTitle(user)}>@{user.name}</span> : <span>{name}</span>);

const hueOf = (name: string) => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
};

/* ── full screen (v0.6) ───────────────────────────────────────────────────────────────────────── */

/**
 * "off", "full" (the Fullscreen API) or "theatre": the CSS stand-in where the API can't take an
 * element full screen (Safari on iPhone), a fixed layer over the whole page. Either way the stage,
 * its status bar and the commentary strip fill the screen; Escape (or the same key) leaves.
 */
export type ScreenMode = "off" | "full" | "theatre";
export type StageScreen = {
  mode: ScreenMode;
  toggle: () => void;
  /** out of full screen for good (to place a bet): the page doesn't go back to where it stood */
  leave: () => void;
};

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
  /** where the page stood when full screen was asked for: browsers don't give it back on their own */
  const from = useRef<number | null>(null);
  useEffect(() => {
    const d = document as FsDoc;
    let timer = 0;
    const sync = () => {
      const on = !!host.current && (d.fullscreenElement ?? d.webkitFullscreenElement ?? null) === host.current;
      setFull(on);
      const y = from.current;
      if (!on && y !== null) {
        from.current = null;
        // once the page is laid out again, and once more after a phone's bars have slid back in
        const back = () => window.scrollTo({ top: y, behavior: "instant" });
        requestAnimationFrame(() => requestAnimationFrame(back));
        timer = window.setTimeout(back, 320);
      }
      // a slow grant landing after the theatre took over: the real thing wins
      if (on) setTheatre(false);
    };
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
      clearTimeout(timer);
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
    from.current = window.scrollY;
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
  const leave = useCallback(() => {
    from.current = null;
    if (full || theatre) toggle();
  }, [full, theatre, toggle]);
  return { mode: full ? "full" : theatre ? "theatre" : "off", toggle, leave };
}

/**
 * Tells the page when its address changes under it: a link to another live game (the "last free try"
 * card has them) is the same page to Next, so nothing would open. In its own Suspense, because
 * reading the address on a static page needs one.
 */
function AddressWatch({ onChange }: { onChange: (g: LiveGame | null) => void }) {
  const q = useSearchParams().get("game");
  useEffect(() => {
    // the address as it is now: a quick second pick may already have moved it on
    const at = new URLSearchParams(window.location.search).get("game");
    void Promise.resolve().then(() => onChange(isLiveGame(at) ? at : null));
  }, [q, onChange]);
  return null;
}

export function LiveArena() {
  const [now, setNow] = useState(0);
  /** null: follow the action (whichever show is on); else the game the viewer picked */
  const [chosen, setChosen] = useState<LiveGame | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const [balanceSlot, setBalanceSlot] = useState<HTMLDivElement | null>(null);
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
    // null, not the current state: Next then keeps its own copy of the address in step (AddressWatch)
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  };
  /** the rounds this page has seen end: the clock alone only knows a game's longest show */
  const [over, setOver] = useState<Partial<Record<LiveGame, number>>>({});
  const onOver = useCallback((g: LiveGame, slot: number) => setOver((o) => (o[g] === slot ? o : { ...o, [g]: slot })), []);
  return (
    <div className={s.wrap} ref={host} data-screen={screen.mode === "off" ? undefined : screen.mode}>
      <Suspense fallback={null}>
        <AddressWatch onChange={setChosen} />
      </Suspense>
      <header className={s.topRow}>
        <h1 className="sr-only">{game ? ARENA_GAMES[game].name : "Live arena"}</h1>
        <nav aria-label="breadcrumb">
          <Link href="/games" className={s.back}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 5l-7 7 7 7" />
            </svg>
            <span className={s.wordMore}>All games</span>
          </Link>
        </nav>
        <LiveTabs now={now} game={game} over={over} onPick={(g) => pick(g)} />
        <button type="button" className={s.followBtn} aria-pressed={chosen === null} onClick={() => pick(null)} title="Put each show on stage as it starts">
          <span className={s.liveDot} aria-hidden />
          <span>
            {chosen === null ? "Following" : "Follow"}
            <span className={s.wordMore}> the action</span>
          </span>
        </button>
        {/* the room puts its balance here: the row stays when the room changes, and the focus on a tab with it */}
        <div className={s.balanceSlot} ref={setBalanceSlot} />
        {/* v0.6: this game's rules and guidelines, open on its own the first time (components/RulesGate.tsx) */}
        {game ? <RulesGate key={game} game={game} auto={autoRules} triggerClassName={`btn btn-ghost btn-sm ${s.rulesKey}`} /> : null}
      </header>
      {game ? (
        <LiveRoom
          key={game}
          game={game}
          onPick={(g) => {
            screen.leave();
            pick(g, true);
          }}
          onWatch={(g) => pick(g)}
          focusPicks={focus === game}
          onFocused={() => setFocus(null)}
          over={over}
          onOver={onOver}
          screen={screen}
          balanceSlot={balanceSlot}
        />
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
    <button type="button" className={`btn btn-ghost btn-sm ${s.screenKey}`} onClick={screen.toggle} aria-pressed={on} aria-label={on ? "Leave full screen (Esc)" : "Watch full screen"} title={on ? "Leave full screen (Esc)" : "Full screen"}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {on ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
      </svg>
    </button>
  );
}

/** the three live games at a glance: which is on, which close when; a tap opens one */
function LiveTabs({ now, game, over, onPick }: { now: number; game: LiveGame | null; over: Partial<Record<LiveGame, number>>; onPick: (g: LiveGame) => void }) {
  const rounds = now ? roundsAt(now) : [];
  return (
    <nav className={s.liveTabs} aria-label="Live games">
      <div className={s.tabRow} role="tablist">
        {LIVE_GAMES.map((g) => {
          const r = rounds.find((x) => x.game === g);
          const at = r ? phaseAt(r, now) : "betting";
          const ph = at === "showing" && r && over[g] === r.slot ? "result" : at;
          // counts to when the page stops taking bets (a few seconds before the off), like the room's clock
          const close = r ? betsCloseAt(r) - now : 0;
          const label = !r
            ? "…"
            : ph === "showing"
              ? "Live now"
              : ph === "betting"
                ? close > 0
                  ? `Bets close ${mmss(close)}`
                  : "Starting…"
                : `Opens in ${mmss(r.closeAt - now)}`;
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

/** the games' names where a phone has room for one word */
const SHORT: Record<LiveGame, string> = { "chog-fight": "Chog", "moncock-fight": "Moncock", "molandak-race": "Derby" };

/** the same words in full and, on a phone, short: the bar stays one line, so the stage under it never moves */
function Fit({ full, short }: { full: string; short: string }) {
  return (
    <>
      <span className={s.wide}>{full}</span>
      <span className={s.slim}>{short}</span>
    </>
  );
}

/**
 * The bar over the stage: this round's clock, and the way on: to the show that's on when it isn't
 * this one, and to a game that takes bets when this one doesn't.
 */
function StatusBar({ g, game, open, onAir, elsewhere, onPick, onWatch }: { g: ReturnType<typeof useLiveArena>; game: LiveGame; open: boolean; onAir?: SlotInfo; elsewhere?: SlotInfo; onPick: (g: LiveGame) => void; onWatch: (g: LiveGame) => void }) {
  const next = g.now ? upcomingLocks(g.now, 1)[0] : null;
  const closes = g.slot ? mmss(betsCloseAt(g.slot) - g.now) : "";
  const over = g.phase === "result";
  /** in full, on a phone, and for a screen reader (no ticking clock in that one) */
  const [full, short, said] =
    g.trouble === "offline"
      ? ["Connection lost. Reconnecting…", "Connection lost. Reconnecting…", "Connection lost. Reconnecting."]
      : g.trouble
        ? ["The arena is taking a short break. Trying again…", "Short break. Trying again…", "The arena is taking a short break. Trying again."]
        : !g.slot
          ? ["Loading the round…", "Loading the round…", "Loading the round."]
          : open
            ? [`Bets close in ${closes}`, `Bets close in ${closes}`, `${ARENA_GAMES[game].name}: bets are open.`]
            : g.phase === "betting"
              ? ["Bets closed · starting…", "Starting…", "Bets are closed. Starting now."]
              : !over
                ? ["Live now · bets closed", "Live now", "Live now. Bets are closed."]
                : onAir
                  ? [`Live now: ${ARENA_GAMES[onAir.game].name}`, "Live now", `Finished. Live now: ${ARENA_GAMES[onAir.game].name}.`]
                  : next
                    ? [`Finished · next: ${ARENA_GAMES[next.game].name} in ${mmss(next.lockAt - g.now)}`, elsewhere ? "Finished" : `Next: ${SHORT[next.game]} in ${mmss(next.lockAt - g.now)}`, "Finished."]
                    : ["Finished", "Finished", "Finished."];
  const watch = !g.trouble && g.slot && onAir && (open || over) ? onAir : null;
  const bet = !g.trouble && g.slot && !open && elsewhere ? elsewhere : null;
  return (
    <div className={s.liveBar} data-keys={watch && bet ? "2" : undefined}>
      <strong aria-hidden>
        <Fit full={full} short={short} />
      </strong>
      <span className="sr-only" role="status">
        {said}
      </span>
      {g.trouble || !g.slot ? null : <span className={s.roomCount}>{g.bettors.players ? `${g.bettors.players} betting` : `${g.bettors.count} in the room`}</span>}
      {watch ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onWatch(watch.game)}>
          <span className={s.liveDot} aria-hidden /> <Fit full={over ? "Watch" : `Watch ${ARENA_GAMES[watch.game].name}`} short={`Watch ${SHORT[watch.game]}`} />
        </button>
      ) : null}
      {bet ? (
        <button type="button" className="btn btn-primary btn-sm" onClick={() => onPick(bet.game)}>
          <Fit full={`Bet on ${ARENA_GAMES[bet.game].name} · ${mmss(betsCloseAt(bet) - g.now)}`} short={`Bet on ${SHORT[bet.game]} · ${mmss(betsCloseAt(bet) - g.now)}`} />
        </button>
      ) : null}
    </div>
  );
}

function LiveRoom({
  game,
  onPick,
  onWatch,
  focusPicks,
  onFocused,
  over,
  onOver,
  screen,
  balanceSlot,
}: {
  game: LiveGame;
  /** to that game's cards, to bet */
  onPick: (g: LiveGame) => void;
  /** to that game's stage, to watch */
  onWatch: (g: LiveGame) => void;
  focusPicks: boolean;
  onFocused: () => void;
  /** the rounds this page has seen end */
  over: Partial<Record<LiveGame, number>>;
  /** this room's round has its result */
  onOver: (g: LiveGame, slot: number) => void;
  screen: StageScreen;
  /** where the page's top row shows this room's balance */
  balanceSlot: HTMLElement | null;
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
  const endedSlot = g.phase === "result" && g.reveal ? (g.slot?.slot ?? null) : null;
  useEffect(() => {
    if (endedSlot !== null) onOver(game, endedSlot);
  }, [game, endedSlot, onOver]);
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
  const formKey = useRef<HTMLButtonElement>(null);
  /** the guide opens under the bet keys, so its key at the top brings it into view */
  const toGuide = useCallback((el: HTMLDivElement | null) => {
    if (el && el.getBoundingClientRect().top > window.innerHeight * 0.6) el.scrollIntoView({ block: "start", behavior: "auto" });
  }, []);
  /** closed from its lower end: back to the key that opened it */
  const hideForm = () => {
    setShowForm(false);
    formKey.current?.focus({ preventScroll: true });
    betEl.current?.scrollIntoView({ block: "start", behavior: "auto" });
  };
  /**
   * The choice screen (v0.6): while the round takes bets, every card shows its details (rating,
   * condition, record, style and specialty, recent results, who's backing it). Once the show is on
   * (and while its result is up) the cards fold to the numbers only (name, corner, price, chance,
   * your stake); "show details" opens them again.
   */
  const betting = g.phase === "betting";
  const [details_, setDetails] = useState(false);
  // "bets close in" counts to when the page stops taking bets (liveRules.betsCloseAt), not to the off
  const closesIn = g.slot ? betsCloseAt(g.slot) - g.now : 0;
  // signed in, or a guest with a try to play here (this round, or none yet): games/shared/guest.ts
  const open = betting && closesIn > 0;
  const canBet = open && (g.signedIn === true || g.guest.canPlay);
  /** a visitor (no account, no guest seat yet): the offer is under the cards, and a card leads to it */
  const visitor = g.signedIn === false && !g.guest.on && g.guest.phase !== "locked";
  const canPick = canBet || (open && visitor);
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
  const balance = g.balance;
  /** what this round's stakes are counted in (you can mix Points and sPoints) */
  const myUnit = unitOf(g.myBets.filter((b) => b.status !== "cancelled" && b.status !== "cancelling"));
  // signed in (not a guest) with less than the smallest stake and nothing on this round yet: no chips,
  // just why and the way to the portal (games/shared/NoPoints.tsx)
  const broke = canBet && g.signedIn === true && !g.guest.on && g.myPicks.length === 0 && cantCoverMin(balance, BET_STEPS[0]);
  // the stake is more than you have: the button can't go, so say why
  const short = canBet && !broke && g.pick >= 0 && balance !== null && balance < g.stake ? `You have ${fmt(balance)} ${gs ? "pretend " : ""}${g.pay.sp ? "sPoints" : "points"}, not enough for a ${fmt(g.stake)} stake. Pick a smaller one.` : null;
  // a guest: chips over the pretend points left are off, and say why
  const chipOff = (b: number) => (gs ? guestChipRefusal(gs, b) : null);
  const offChips = gs ? BET_STEPS.filter((b) => chipOff(b) !== null) : [];
  const fits = BET_STEPS.filter((b) => chipOff(b) === null);
  const chipNote = offChips.length
    ? `${sentence(chipOff(offChips[0]) ?? "")}: ${fits.length ? `chips over ${fmt(fits[fits.length - 1])} are off.` : "no chip fits."} `
    : "";
  const chipNoteId = `guest-chips-${game}`;
  // a stake placed now: can it still get a cancel button? (none in the last few seconds of betting)
  const cancelFor = g.slot ? cancelWindowAt(g.slot.lockAt, g.now) : 0;
  const cancelNote =
    cancelFor >= LIVE_BETS.cancelMs
      ? `Cancel within ${LIVE_BETS.cancelMs / 1000} s (not in the last ${CANCEL_STOPS_BEFORE_CLOSE_MS / 1000} s)`
      : cancelFor > 0
        ? `Cancel within ${Math.ceil(cancelFor / 1000)} s`
        : `Too late to cancel: cancellations end ${CANCEL_STOPS_BEFORE_CLOSE_MS / 1000} s before bets close`;

  // another game still taking bets (with time to pick), closing soonest: one tap away while this one runs
  const elsewhere = g.now ? openElsewhere(game, g.now) : undefined;
  const onAir = g.now ? liveElsewhere(game, g.now, over) : undefined;
  const elsewhereGame = elsewhere?.game;

  // a visitor who takes the guest offer while this round is closed goes on to the game that takes bets
  const wasVisitor = useRef(false);
  useEffect(() => {
    if (visitor) {
      wasVisitor.current = true;
      return;
    }
    if (!wasVisitor.current || !g.guest.on) return;
    wasVisitor.current = false;
    if (!open && elsewhereGame) onPick(elsewhereGame);
  }, [visitor, g.guest.on, open, elsewhereGame, onPick]);
  const offerEl = useRef<HTMLDivElement>(null);
  /** a visitor tapped a card: it's marked, and the offer opens with the cursor in the name field */
  const toOffer = () => {
    const el = offerEl.current;
    if (!el) return;
    const name = el.querySelector("input");
    if (name) name.focus({ preventScroll: true });
    // GuestOffer opens on its own key, and puts the cursor in the name field itself
    else el.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')?.click();
    requestAnimationFrame(() => el.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" }));
  };

  return (
    <>
      {/* signed out and not playing as a guest: there is no balance to show */}
      {balanceSlot && (g.signedIn !== false || gs || demo)
        ? createPortal(
            <div className={s.balance}>
              {gs ? <GuestBadge session={gs} /> : <PayWithLabel pay={g.pay} label={demo ? "Demo · pretend points" : "Your points"} locked={g.placing || g.boosting !== null} />}
              <strong>{balance !== null ? fmt(balance) : g.signedIn === false ? "—" : "…"}</strong>
            </div>,
            balanceSlot,
          )
        : null}

      {/* the screen: what full screen keeps (the clock, the stage, the commentary) */}
      <div className={s.screen}>
      <StatusBar g={g} game={game} open={open} onAir={onAir} elsewhere={elsewhere} onPick={onPick} onWatch={onWatch} />

      <div className={s.stage} data-kind={cfg.kind} ref={stageEl}>
        <div className={s.poster} data-hidden={ready3d ? "1" : undefined} aria-hidden={ready3d || undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a still pre-encoded at its final size */}
          <img className={s.still} src={`/games/${game}/stage.webp`} alt="" width={1600} height={800} fetchPriority="high" decoding="async" data-dim={lineup ? "1" : undefined} />
          <FlatShow />
        </div>
        <button type="button" className={`btn btn-ghost btn-sm ${s.mute}`} onClick={g.toggleMute} aria-pressed={g.muted} aria-label={g.muted ? "Turn sound on" : "Mute sound"}>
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
        {fight && lineup ? (
          <StageGuard game={game}>
            <FightBars names={lineup.entrants.map((e) => e.name)} />
          </StageGuard>
        ) : null}
        {tier && open3d && g.slot && (
          <StageGuard game={game}>
            <ArenaStage game={game} quality={tier.quality} constrained={tier.constrained} reducedMotion={reduced} className={s.canvas} />
          </StageGuard>
        )}
        {/* v0.6 power boost: the banner on the stage for everyone watching (nothing for the Derby) */}
        <BoostOverlay game={game} />
        {/* the words under the stage say it too, and stay */}
        {myResult && g.slot ? (
          <div key={g.slot.slot} className={s.stageResult} data-won={myResult.win > myResult.stake && !myResult.refunded ? "1" : undefined} aria-hidden>
            {resultLine(myResult, myUnit, !!gs)}
          </div>
        ) : null}
      </div>
      {/* the live call (Chog Fight's ring walks and fight, the Derby): renders nothing for other games */}
      <Commentary game={game} />
      </div>

      {g.phase === "result" && g.reveal && lineup ? (
        <div className={s.liveResult} data-won={myResult && myResult.win > 0 && !myResult.refunded ? "1" : undefined}>
          <p>
            <strong>{who(g.reveal.winner)}</strong> {cfg.kind === "race" ? "wins the race" : "wins the fight"}.
          </p>
          {myResult ? (
            <p>
              {gs?.round
                ? sentence(guestResultLine(gs.round))
                : myResult.refunded
                ? `Your ${fmt(myResult.stake)} ${myUnit} came back (round re-check).`
                : myResult.win > 0
                  ? myUnit !== "points"
                    ? `${verbs.won} ${fmt(myResult.win)} points on ${fmt(myResult.stake)} ${myUnit} staked.`
                    : `${verbs.won} ${fmt(myResult.win)} back on ${fmt(myResult.stake)} staked (${myResult.win - myResult.stake >= 0 ? "+" : "−"}${fmt(Math.abs(myResult.win - myResult.stake))}).`
                  : `${verbs.lost} −${fmt(myResult.stake)} ${myUnit}.`}
            </p>
          ) : g.myPicks.length ? (
            <p>Settling your bets…</p>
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
                    <span>
                      <Who name={p.name} user={p.user} />
                      {p.bot ? <em className={s.houseTag}>House</em> : null}
                    </span>
                    <span>{fmt(p.win)} back</span>
                  </li>
                ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className={s.livePanels}>
        <div className={s.panel} ref={betEl} style={{ scrollMarginTop: 84 }}>
          <div className={s.lineupHead}>
            <h2>{betting ? (fight ? "Back a corner" : verbs.pick) : g.phase === "showing" ? "Live now: the numbers" : "The numbers"}</h2>
            <button type="button" ref={formKey} className={fg.toggle} aria-expanded={showForm} aria-controls="form-guide" onClick={() => setShowForm((v) => !v)}>
              {showForm ? "Hide form guide" : "Form guide"}
            </button>
          </div>
          <div className={s.lineup} data-kind={cfg.kind} data-compact={!details_ ? "1" : undefined} role="radiogroup" aria-label={fight ? "Corners: red or blue" : "Runners"}>
            {(lineup?.entrants ?? []).map((e, i) => {
              const chance = lineup ? Math.round((e.weight / lineup.total) * 1000) / 10 : 0;
              const d = info?.[i];
              // players and the house crowd apart: only a player's points are real
              const backs = g.bettors.list.filter((b) => b.pick === i && !b.house);
              const backed = backs.reduce((a, b) => a + b.stake, 0);
              const houseBacks = g.bettors.list.filter((b) => b.pick === i && b.house).length;
              const mineOn = g.myPicks.find((p) => p.pick === i);
              // the card being chosen: only while you can still bet (after the lock, your bets show as backed)
              const chosen = canPick && g.pick === i;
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
              const special = fl?.spec ? { k: "Specialty", v: fl.spec, title: fl.specLine } : prof ? { k: "Best at", v: prof.strengths[0], title: undefined } : null;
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
                  disabled={!canPick}
                  onClick={() => {
                    if (g.pick !== i) buzz();
                    if (visitor) {
                      g.setPick(i);
                      toOffer();
                    } else g.setPick(g.pick === i ? -1 : i);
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
                  {/* always: the name, the odds, the chance and recent form; the rest is one tap away */}
                  {details_ && d ? (
                    <span className={s.more}>
                      <span className={s.meta}>
                        <span>Rating {rating}</span>
                        <span className={s.form} data-form={cond >= 1.05 ? "hot" : cond <= 0.95 ? "cold" : "steady"}>
                          {conditionText(cond)}
                        </span>
                        {fl ? <span>{fl.rec}</span> : null}
                        {fl ? (
                          <span className={fg.cardRest} data-rest={fl.state}>
                            {fl.rest}
                          </span>
                        ) : null}
                        <span>{sentence(styleLabel(e.id, e.style) ?? d.style)}</span>
                      </span>
                      {prof ? (
                        <span className={s.special}>
                          <span>
                            &ldquo;{prof.nickname}&rdquo; · {sentence(prof.type)} · {prof.stance}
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
                      {backs.length || houseBacks ? (
                        <span className={s.backers}>
                          {[backs.length ? `${backs.length} backing · ${fmt(backed)} points` : "", houseBacks ? `${houseBacks} house` : ""].filter(Boolean).join(" · ")}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                  {last.length ? (
                    <span className={s.lastRow}>
                      <span>Last {last.length}</span>
                      {last.map((r) => {
                        const won = r.place === 1;
                        return (
                          <i key={r.slot} data-won={won || undefined} title={fight ? `${won ? "Beat" : "Lost to"} ${r.vs ?? "…"}${r.how ? ` · ${r.how}` : ""}` : `${r.place} of ${r.of}`}>
                            {fight ? (won ? "W" : "L") : r.place}
                          </i>
                        );
                      })}
                    </span>
                  ) : null}
                  <span className={s.meter} style={{ ["--p" as string]: `${Math.min(100, chance)}%` }}>
                    <i aria-hidden />
                    {chance}%
                  </span>
                  {mineOn ? <span className={s.yourStake}>You: {fmt(mineOn.stake)}</span> : null}
                  {chosen ? (
                    <span className={s.pickBadge} aria-hidden>
                      ✓
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {lineup ? (
            <button type="button" className={s.detailsKey} aria-expanded={details_} onClick={() => setDetails((v) => !v)}>
              {details_ ? "Hide details" : fight ? "Fighter details" : "Runner details"}
            </button>
          ) : null}

          {gs && g.guest.phase === "locked" ? (
            // every guest try here is used: what the last one did (pretend) and the way to keep playing
            <GuestUsed game={game} session={gs} tone="night" />
          ) : g.signedIn === false && !g.guest.on ? (
            <div ref={offerEl}>
              <GuestOffer
                game={game}
                tone="night"
                title={
                  open
                    ? g.pick >= 0
                      ? `Bet on ${who(g.pick)}`
                      : "Bet on this round"
                    : elsewhere
                      ? `Next bets: ${ARENA_GAMES[elsewhere.game].name}, ${mmss(betsCloseAt(elsewhere) - g.now)} left`
                      : "Play the next round"
                }
              />
            </div>
          ) : broke ? (
            <p className={s.line} role="status">
              <NoPointsNote balance={g.mine?.balance ?? 0} minStake={BET_STEPS[0]} linkClass="link tap" pay={g.pay} />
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
                  ? "Placing…"
                  : g.pick < 0
                    ? g.myPicks.length
                      ? "Pick another card"
                      : fight
                        ? "Pick red or blue"
                        : verbs.pick
                    : `${have ? "Add" : "Bet"} ${fmt(g.stake)} ${have ? "to" : "on"} ${who(g.pick)}`}
              </button>
            </div>
          ) : g.phase === "betting" ? (
            <p className={s.line}>{closesIn > 0 ? "Loading your points…" : `Bets are closed. The ${cfg.playUnit} starts in ${g.slot ? mmss(g.slot.lockAt - g.now) : "…"}`}</p>
          ) : (
            <p className={s.line}>
              Bets are closed on this one. The next {cfg.name} opens in {g.slot ? mmss(g.slot.closeAt - g.now) : "…"}.{" "}
              {elsewhere ? (
                <button type="button" className={s.jump} onClick={() => onPick(elsewhere.game)}>
                  Bet on {ARENA_GAMES[elsewhere.game].name}: closes in {mmss(betsCloseAt(elsewhere) - g.now)}
                </button>
              ) : null}
            </p>
          )}
          {/* why the button can't go comes first (a tap clears an old message), then the last message, then what a win pays */}
          {canBet && !broke && (why || short) ? (
            <p className={s.line} role="status">
              {sentence(why ?? short ?? "")}
            </p>
          ) : g.message ? (
            <p className={s.line} role="status">
              {sentence(g.message)}
            </p>
          ) : canBet && g.pick >= 0 && lineup ? (
            <p className={s.line}>
              {gs ? "A win would pay" : "A win pays"} {fmt(winFor(lineup, g.pick, [...onChosen, g.stake], g.slot?.lockAt))}
              {have ? ` on your ${fmt(have + g.stake)}` : ""}
              {gs ? " pretend points" : " points"}. {cancelNote}.
            </p>
          ) : null}
          {/* under the bet key, never over it: a new bet must not push the key from under the finger */}
          {g.myBets.length ? <MyBets g={g} lineup={lineup} fight={fight} /> : null}
          {/* v0.6 power boost: bettors can power up a fighter during the show (visual only, never the result) */}
          <BoostPanel view={g.boostView} boosting={g.boosting} message={g.boostMessage} onBoost={g.boost} demo={demo} sp={g.pay.sp} />
          {/* a guest, where they bet: what pretend points mean, and why some chips are off */}
          {canBet && gs ? (
            <p className={s.small} id={chipNoteId} aria-live="polite">
              {chipNote}
              {guestBetNote(gs)}
            </p>
          ) : null}

          {showForm && lineup ? (
            <div id="form-guide" ref={toGuide} style={{ scrollMarginTop: 84 }}>
              <FormGuidePanel guide={form.guide} failed={form.failed} retry={form.retry} lineup={lineup} kind={cfg.kind} />
              <div className={fg.hide}>
                <button type="button" className={fg.toggle} onClick={hideForm}>
                  Hide form guide
                </button>
              </div>
            </div>
          ) : null}

          <details className={s.fold}>
            <summary>Fairness {g.verification === "ok" ? "· This round is verified" : g.verification === "fail" ? "· Check failed" : ""}</summary>
            <dl className={s.fair}>
              <dt>Server seed hash (fixed when the round opened)</dt>
              <dd className={s.mono}>{g.pub?.serverSeedHash ?? "…"}</dd>
              <dt>Client seed · nonce</dt>
              <dd className={s.mono}>{g.reveal ? `${g.reveal.clientSeed} · ${g.reveal.nonce}` : g.slot ? `live-${g.slot.game}-${g.slot.slot} · ${g.slot.slot}` : "…"}</dd>
              <dt>Server seed</dt>
              <dd className={s.mono}>{g.reveal?.serverSeed ?? "Revealed when betting closes"}</dd>
              {g.pub?.boostSeal ? (
                <>
                  <dt>Boost seed hash · boost seed (the second chance)</dt>
                  <dd className={s.mono}>
                    {g.pub.boostSeal.hash} · {g.pub.boostSeal.seed ?? "Revealed after the show"}
                  </dd>
                </>
              ) : null}
            </dl>
            <p className={s.small}>
              Everyone watches the same round. Its lineup and odds come from the hash above, published before the first bet; the seed is revealed when betting closes and this page re-checks
              the lineup, the winner and the show in your browser. Names tagged House are run by the site and bet house points: your points only ever move with your own bets.
            </p>
          </details>
        </div>

        <aside className={s.panel} aria-label="Who's betting">
          <div className={s.lineupHead}>
            <h2>{g.bettors.count} in the room</h2>
            <span className={s.hint}>
              {g.bettors.players === 0
                ? "House crowd so far"
                : `${g.bettors.players} player${g.bettors.players === 1 ? "" : "s"}, ${g.bettors.count - g.bettors.players} house`}
            </span>
          </div>
          {g.bettors.list.length === 0 ? (
            <p className={s.small}>No bets yet. Yours can be the first.</p>
          ) : (
            <ul className={s.bettors}>
              {g.bettors.list.slice(0, 10).map((b, i) => (
                <li key={`${b.name}-${b.at}-${i}`} className={s.bettor}>
                  <span className={s.avatar} style={{ ["--h" as string]: hueOf(b.name) }} aria-hidden>
                    {initials(b.user?.name ?? b.name)}
                  </span>
                  <span className={s.bettorName}>
                    <Who name={b.name} user={b.user} />
                    {b.house ? <em className={s.houseTag}>House</em> : null}
                  </span>
                  <span data-corner={fight && b.pick < 2 ? b.pick : undefined} className={s.bettorPick}>
                    {fmt(b.stake)} on {who(b.pick)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {/* the round before: not while this round's own result is up */}
          {g.pub?.previous && winner < 0 ? (
            <p className={s.small}>
              Last {cfg.name}: {cornerName(g.pub.previous.winner, g.pub.previous.lineup.entrants[g.pub.previous.winner]?.name ?? "", fight)} won.
            </p>
          ) : null}
        </aside>
      </div>
    </>
  );
}

const STATUS: Record<LiveBetRecord["status"], string> = {
  placing: "Confirming…",
  placed: "Placed",
  void: "Not taken",
  cancelling: "Cancelling…",
  cancelled: "Cancelled, refunded",
  settled: "Settled",
  refunded: "Refunded",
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
        <h3 className={s.subhead}>Your bets</h3>
        <span className={s.hint}>
          {picks}
          {live.length && lineup ? ` · a win pays ${live.map((p) => `${fmt(winFor(lineup, p.pick, g.stakesOn(p.pick), g.slot?.lockAt))} (${who(p.pick)})`).join(" or ")}` : ""}
        </span>
      </div>
      <ul className={s.myBetList}>
        {g.myBets.map((b) => {
          const left = g.cancelLeft(b);
          const name = who(b.pick);
          const result = b.status === "settled" ? ((b.win ?? 0) > 0 ? `${b.saved ? "Second chance" : "Won"} ${signedPoints(b.sp ? b.win! : b.win! - b.stake)}` : `Lost ${signedPoints(-b.stake)}`) : STATUS[b.status];
          return (
            <li key={b.req ?? `${b.n}`} className={s.myBet} data-status={b.status} data-won={b.status === "settled" && (b.win ?? 0) > 0 ? "1" : undefined}>
              <span className={s.myBetWhat} data-corner={fight && b.pick < 2 ? b.pick : undefined}>
                <strong>{fmt(b.stake)}</strong>
                {b.sp ? " sPoints" : ""} on {name}
              </span>
              <span className={s.myBetState}>{result}</span>
              {left > 0 ? (
                <button
                  type="button"
                  className={s.cancelBtn}
                  disabled={g.cancelling !== null}
                  onClick={() => void g.cancel(b)}
                  style={{ ["--left" as string]: `${(left / LIVE_BETS.cancelMs) * 100}%` }}
                  aria-label={`Cancel your ${fmt(b.stake)}${b.sp ? " sPoints" : ""} on ${name}, ${Math.ceil(left / 1000)} seconds left`}
                >
                  {g.cancelling === b.n ? "Cancelling…" : `Cancel bet · ${Math.ceil(left / 1000)}s`}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
