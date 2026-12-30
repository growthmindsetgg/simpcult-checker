"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSession } from "@/lib/useSession";
import { finishGuestRound, guestPhase, guestStoreOf, stakeRefusal } from "../../shared/guest";
import { useGuest } from "../../shared/useGuest";
import { usePayWith } from "../../shared/PayWith";
import { amountIn, moved, purseOf } from "../../shared/purse";
import { guestLiveBet, guestLiveCancel, guestLiveMine, guestLiveMissed, guestLiveOutcome, guestLiveSettle, liveGuestId } from "./guestLive";
import { DEFAULT_BET } from "../config";
import { settle } from "../engine";
import { scriptFor, verifyRound } from "../fair";
import { LIVE, LIVE_BETS, liveLineup, liveScriptVersion, phaseAt, type LiveGame, type LivePhase } from "../live/schedule";
import type { LiveBetRecord, LiveBetResponse, LiveBettor, LiveCancelResponse, LiveError, LiveMine, LivePublic } from "../live/types";
import { arenaShow } from "./showStore";
import { conduct, type Conducting } from "./conductor";
import { cancelLeftOf, shownPickOf } from "./liveRules";
import { ENTRANCE } from "./three/chog/entrance";
import { demoOn, demoSnapshot } from "./demo";
import { loadMuted, setMuted as persistMuted, sfx, unlock } from "./sound";
// v0.6: the fight power boost
import { BOOST, boostBackOn, boostChance, boostName, boostView as boostViewOf, boostWindow, cornerOf, isBoostGame, mergeBoosts } from "../live/boost";
import type { LiveBoost, LiveBoostResponse } from "../live/types";
import { boostStage } from "./three/boost/store";

/** a short tick under the finger (phones that can) */
const buzzSoft = () => {
  try {
    navigator.vibrate?.(8);
  } catch {}
};

/**
 * One live game's client: its shared round, the same for everyone. The server's clock decides everything
 * (the slot, the lock, the reveal); this hook keeps a clock offset, fetches the public round on a
 * schedule (a few seconds apart while betting, once at the lock for the reveal, once after the
 * show for results, once when the next round opens; at once when a hidden tab comes back), and
 * starts the show at the shared moment, so a viewer who arrives mid-fight joins it where everyone
 * else is.
 *
 * Bets are optimistic: a stake shows at once, the server's answer reconciles it (a refusal
 * takes it back with the reason; a pending debit shows as pending until settlement decides). A
 * wallet backs up to LIVE_BETS.maxPicks contestants a round and can add to any of them until
 * betting closes; each stake can be cancelled for LIVE_BETS.cancelMs after it's placed, never in
 * the last LIVE_BETS.cancelCutoffMs before the off.
 *
 * "Your pick" (what the stage lights and the call talks about) is liveRules.shownPickOf: the card
 * you tapped only while you can still bet on it (and only if it's backed or you've no bets yet),
 * else the one you have most on. The tapped card clears after a bet or a cancel on it.
 */

export type Verification = "none" | "checking" | "ok" | "fail";
type Res<T> = { ok: true; data: T; age: number } | { ok: false; status: number; err: LiveError };

/** when Chog Fight's walk-out call plays, before the bell: the entrance's sting (ENTRANCE.windowMs − ENTRANCE.stingAt) */
const WALKOUT_CALL_MS = ENTRANCE.windowMs - ENTRANCE.stingAt;
/** the bettors list refreshes this often while betting (the bots arrive on the client's own clock) */
const POLL_BETTING_MS = 30_000;
/** a tab back in view refetches at once; viewers coming back within this share the CDN's copy */
const SEEN_BUCKET_MS = 4_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** a fresh id for one bet request: a retry sends the same one, so the server never takes it twice */
const newReq = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replace(/-/g, "") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
/** stakes that hold points on the round (what the pick and size limits count) */
const HOLDING = new Set(["placing", "placed"]);
/** stakes that count toward what you have on a contestant (shown on its card and in the result) */
const COUNTS = new Set(["placing", "placed", "settled", "refunded"]);
const sameStake = (a: LiveBetRecord, b: LiveBetRecord) => a.game === b.game && a.slot === b.slot && (a.req && b.req ? a.req === b.req : a.n === b.n);

/** what you have on one contestant this round */
export type MyPick = {
  pick: number;
  stake: number;
  win: number;
  done: boolean;
  refunded: boolean;
  /** it lost, and your boost's second chance paid it as a win */
  saved: boolean;
  /** your boosts on it, once settled (rounds whose boosts pay back): points spent, points returned */
  boost: { spent: number; back: number };
};

async function get<T>(url: string, init?: RequestInit): Promise<Res<T>> {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000), headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    // an answer cut off half way is a lost answer (the catch below), never an empty "ok"
    const data = r.ok ? await r.json() : await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, data: data as T, age: Number(r.headers.get("age") ?? 0) || 0 };
    return { ok: false, status: r.status, err: { code: "server", error: "Something went wrong. Try again in a moment.", ...(data as object) } as LiveError };
  } catch {
    return { ok: false, status: 0, err: { code: "server", error: "You seem to be offline. Check your connection and try again." } };
  }
}

/** demo mode's pretend wallet, shared by the three games' rooms (switching games keeps it) */
const demoStore: { current: { balance: number; bets: LiveBetRecord[]; boosts?: { game: LiveGame; slot: number; pick: number; cost: number }[] } | null } = { current: null };

/**
 * The server clock, as the rooms have measured it (shared: switching games keeps the estimate, and
 * the page's tabs and "follow the action" run on it too). Date.now() until the first round arrives.
 */
const clock = { offset: 0 };
export const liveNow = () => Date.now() + clock.offset;

/**
 * Signed out: /me answered 401 for the session we knew of then (`addr`, null: none). It isn't asked
 * again (each round change used to, a 401 each) until the session changes: a sign-in from the
 * menu's wallet button sets the shared ["session"] query, a sign-in on /join comes back with it set.
 * Shared by the rooms, like the clock: a room switch doesn't ask again either.
 */
const meAuth: { blocked: boolean; addr: string | null } = { blocked: false, addr: null };

export function useLiveArena(game: LiveGame) {
  const [pub, setPub] = useState<LivePublic | null>(null);
  /** your balance and bets as the server has them (a guest's are read from this browser instead: `mine` below) */
  const [serverMine, setMine] = useState<LiveMine | null>(null);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [pick, setPick] = useState(-1);
  const [stake, setStake] = useState<number>(DEFAULT_BET);
  const [message, setMessage] = useState<string | null>(null);
  const [placing, setPlacing] = useState(false);
  /** the stake number being cancelled right now */
  const [cancelling, setCancelling] = useState<number | null>(null);
  const [verification, setVerification] = useState<Verification>("none");
  const [muted, setMutedState] = useState(false);
  const [now, setNow] = useState(0);
  const [trouble, setTrouble] = useState<"offline" | "break" | null>(null);
  /** round requests lost in a row */
  const missed = useRef(0);
  const lastSlot = useRef<number | null>(null);
  const shown = useRef<number | null>(null);
  const stopSound = useRef<Conducting | null>(null);
  /** performance.now() of the open round's lock, as first worked out while betting: the show starts on the same instant (no jump from the walk-outs into the fight) */
  const lockPerf = useRef<{ slot: number; at: number } | null>(null);
  /** the round whose walk-out call has played (Chog Fight's pre-show) */
  const walked = useRef<number | null>(null);
  /**
   * `mine`'s version: every /me request takes the next number, and so does every change made here
   * (an optimistic stake, a bet or cancel answer). A /me answer only lands if nothing newer has
   * since, so a slow, older one can't wipe a stake you just placed.
   */
  const mineV = useRef(0);
  /**
   * the server session's wallet (undefined while it isn't known: being looked up, or the lookup
   * failed and nothing is known from before), for the 401 memo and guest mode. A failed lookup is
   * never "signed out": a signed-in former guest would get the guest room. The query retries on
   * focus and reconnect.
   */
  const sess = useSession();
  const sessionAddr = sess.isPending || (sess.isError && sess.data === undefined) ? undefined : (sess.serverSession?.address?.toLowerCase() ?? null);
  const sessionRef = useRef<string | null | undefined>(undefined);

  /**
   * Guest mode (games/shared/guest.ts): a visitor who isn't signed in and has started a guest try
   * bets pretend points on these same live rounds, kept in this browser and never sent: no bet,
   * cancel or /me request. Whether you're signed in comes from the session query, not /me: with a
   * guest try stored, /me waits until the session is known, and a signed-in session always gets
   * today's flow. Demo mode (?demo=1, dev and previews) is its own path, untouched.
   */
  const guest = useGuest(game);
  /** this game's guest seat (each game has its own tries) */
  const guestStore = guestStoreOf(game);
  const demo = useSyncExternalStore(demoSnapshot.subscribe, demoSnapshot.get, demoSnapshot.server);
  const guestOn = !demo && guest.session !== null && sessionAddr === null;
  /** a guest try is stored but the session isn't known yet: nothing is asked of /me until it is */
  const guestHold = !demo && guest.session !== null && sessionAddr === undefined;
  /** loadMine held /me back for a stored guest try while the session was unknown: ask once it's known */
  const heldMe = useRef(false);
  /** the same test inside callbacks, read fresh (storage and the session as they are now) */
  const guestNow = useCallback(() => !demoOn() && guestStore.get() !== null && sessionRef.current === null, [guestStore]);
  const guestMine = useMemo(() => (guestOn ? guestLiveMine(guest.session, game, 0) : null), [guestOn, guest.session, game]);
  const mine = guestOn ? guestMine : serverMine;
  const purse = useMemo(() => (mine ? purseOf(mine) : null), [mine]);
  /** Points or sPoints: what the next stake or boost is paid with (games/shared/PayWith.tsx) */
  const pay = usePayWith(purse, guestOn || demo);
  const balance = purse ? amountIn(purse, pay.sp) : null;
  const guestName = guest.session?.name ?? null;

  const serverNow = useCallback(() => liveNow(), []);

  // a new room starts with an empty stage: the last room's lineup and round never flash in this one's set
  useEffect(() => {
    arenaShow.set({ game, lineup: null, pick: -1, picks: undefined, round: null, closesAt: null });
  }, [game]);
  useEffect(() => {
    void Promise.resolve().then(() => setMutedState(loadMuted()));
    // the first tap anywhere on the page wakes the sound up (browsers only allow audio after one),
    // so a viewer who only watches still hears the crowd
    const wake = () => unlock();
    window.addEventListener("pointerdown", wake, { once: true });
    return () => {
      window.removeEventListener("pointerdown", wake);
      stopSound.current?.();
      sfx.end();
      // leaving the room: nothing of this room's picks stays lit on a stage someone else sets up
      arenaShow.set({ pick: -1, picks: undefined });
    };
  }, []);
  const toggleMute = useCallback(() => {
    setMutedState((m) => {
      persistMuted(!m);
      if (m) unlock();
      return !m;
    });
  }, []);

  // "Bet cancelled. 50 points back." is news for a moment, not for the whole show
  useEffect(() => {
    if (!message?.startsWith("Bet cancelled.")) return;
    const id = window.setTimeout(() => setMessage((m) => (m === message ? null : m)), 5_000);
    return () => window.clearTimeout(id);
  }, [message]);

  /* ── the public round ── */
  const loadPublic = useCallback(async (key: string) => {
    const t0 = Date.now();
    const r = await get<LivePublic>(`/api/games/arena/live?game=${game}&k=${encodeURIComponent(key)}`);
    if (!r.ok) {
      // one lost answer is nothing (it asks again by itself); from the second in a row the page says so
      if (++missed.current >= 2) setTrouble(r.status === 0 ? "offline" : "break");
      return null;
    }
    missed.current = 0;
    setTrouble(null);
    // the CDN may hand back a copy a few seconds old: its Age corrects the server's `now`
    clock.offset = r.data.now + r.age * 1000 + (Date.now() - t0) / 2 - Date.now();
    // a new slot: the old pick doesn't carry over
    if (lastSlot.current !== null && lastSlot.current !== r.data.slot.slot) {
      setPick(-1);
      setMessage(null);
      setVerification("none");
    }
    lastSlot.current = r.data.slot.slot;
    setPub(r.data);
    return r.data;
  }, [game]);

  /* ── your balance and bets ── */
  const loadMine = useCallback(async () => {
    if (demoOn()) {
      demoStore.current ??= { balance: 10_000, bets: [] };
      mineV.current++;
      setSignedIn(true);
      setMine({ now: serverNow(), balance: demoStore.current.balance, bets: [...demoStore.current.bets] });
      return;
    }
    // a guest try in this browser: its pretend wallet is local, so /me isn't asked while signed out,
    // and waits while the session isn't known yet (asked again once it is, below). Signed in: /me
    if (guestStore.get() !== null && typeof sessionRef.current !== "string") {
      if (sessionRef.current === null) {
        mineV.current++;
        setSignedIn(false);
      } else heldMe.current = true;
      return;
    }
    // refused for this same session already: don't ask again (a sign-in changes the session)
    if (meAuth.blocked && (sessionRef.current ?? null) === meAuth.addr) {
      setSignedIn(false);
      return;
    }
    const v = ++mineV.current;
    const r = await get<LiveMine>("/api/games/arena/live/me", { cache: "no-store" });
    // something newer landed while this was out (a later /me, or your own bet or cancel): drop it
    if (v !== mineV.current) return;
    if (r.ok) {
      meAuth.blocked = false;
      setSignedIn(true);
      setMine(r.data);
    } else if (r.status === 401) {
      meAuth.blocked = true;
      meAuth.addr = sessionRef.current ?? null;
      setSignedIn(false);
      setMine(null);
    }
  }, [serverNow, guestStore]);

  // the session the 401 memo compares with (set before the first /me below runs)
  useEffect(() => {
    sessionRef.current = sessionAddr;
  }, [sessionAddr]);
  useEffect(() => {
    void Promise.resolve().then(loadMine);
  }, [loadMine]);
  // signed in, out, or switched wallet since the last /me: ask again (the first answer only if
  // /me was refused for a different session than this one)
  const seenAddr = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (sessionAddr === undefined) return;
    const was = seenAddr.current;
    seenAddr.current = sessionAddr;
    if (was === sessionAddr) return;
    if (was === undefined && !(meAuth.blocked && meAuth.addr !== sessionAddr)) return;
    void Promise.resolve().then(loadMine);
  }, [sessionAddr, loadMine]);
  // a stored guest try held /me back until the session was known (loadMine): now it is, look
  useEffect(() => {
    if (sessionAddr === undefined || !heldMe.current) return;
    heldMe.current = false;
    void Promise.resolve().then(loadMine);
  }, [sessionAddr, loadMine]);

  /* the fetch schedule: while betting, every few seconds; then the reveal, the results, the next round */
  useEffect(() => {
    let stop = false;
    let wake: (() => void) | null = null;
    /** sleep, cut short when the tab comes back into view (true: woken early) */
    const nap = (ms: number) =>
      new Promise<boolean>((done) => {
        const id = window.setTimeout(() => {
          wake = null;
          done(false);
        }, ms);
        wake = () => {
          window.clearTimeout(id);
          wake = null;
          done(true);
        };
      });
    // a hidden tab sleeps until the lock: coming back, look now rather than then
    const onVisible = () => {
      if (!document.hidden) wake?.();
    };
    document.addEventListener("visibilitychange", onVisible);
    void (async () => {
      let p = await loadPublic("first");
      while (!stop) {
        const t = serverNow();
        if (!p) {
          await nap(4_000);
          if (stop) return;
          p = await loadPublic(`retry-${Math.floor(t / 4000)}`);
          continue;
        }
        const { slot, reveal } = p;
        const settleAt = reveal ? slot.lockAt + reveal.showMs : Infinity;
        let wait: number;
        let key: string;
        if (t >= slot.closeAt) {
          wait = 300;
          key = `open-${slot.slot + 1}`;
        } else if (t < slot.lockAt) {
          wait = document.hidden ? slot.lockAt - t + 400 : Math.min(POLL_BETTING_MS, slot.lockAt - t + 400);
          key = t + wait >= slot.lockAt ? `lock-${slot.slot}` : `bet-${slot.slot}-${Math.floor((t + wait) / POLL_BETTING_MS)}`;
        } else if (!reveal) {
          wait = 800;
          key = `lock-${slot.slot}-${Math.floor(t / 800)}`;
        } else if (t < settleAt + 1500) {
          wait = settleAt + 1500 - t;
          key = `done-${slot.slot}`;
        } else if (!p.results) {
          wait = 3_000;
          key = `done-${slot.slot}-${Math.floor(t / 3000)}`;
        } else {
          wait = slot.closeAt - t + 300;
          key = `open-${slot.slot + 1}`;
        }
        const early = await nap(Math.max(200, wait));
        if (stop) return;
        const was = p;
        try {
          p = (await loadPublic(early ? `seen-${slot.slot}-${Math.floor(serverNow() / SEEN_BUCKET_MS)}` : key)) ?? p;
          // the round just settled, or a new one opened: your balance and bets moved
          if (p.slot.slot !== was.slot.slot || (p.results && !was.results)) void loadMine();
        } catch (e) {
          // an answer this page can't read must not end the schedule: the show would stop for good
          console.error("[live] round not read", e);
          p = null;
        }
      }
    })();
    return () => {
      stop = true;
      document.removeEventListener("visibilitychange", onVisible);
      (wake as (() => void) | null)?.();
    };
  }, [loadPublic, loadMine, serverNow]);

  /* a one-second tick for the countdowns and the bettors arriving */
  useEffect(() => {
    const tick = () => setNow(serverNow());
    const id = window.setInterval(tick, 1000);
    void Promise.resolve().then(tick);
    return () => window.clearInterval(id);
  }, [serverNow]);

  const slot = pub?.slot ?? null;
  const reveal = pub?.reveal ?? null;
  const t = now || pub?.now || 0;
  const phase: LivePhase = slot ? phaseAt(slot, t, reveal?.showMs) : "betting";
  /** you can still be choosing a card: betting, and the round not yet revealed (the tick can lag the reveal) */
  const choosingOpen = phase === "betting" && !reveal;
  /** the card being chosen (-1: none); gone once betting is over */
  const choosing = choosingOpen ? pick : -1;
  // the room while bets are open: a low murmur of people finding their seats
  useEffect(() => {
    if (phase !== "betting" || muted) return;
    sfx.crowd(0.22);
  }, [phase, muted, t]);
  // Chog Fight's walk-outs (three/chog/entrance.ts): the ring announcer calls the fighters in as the
  // lights go down, ~24 s before the bell (once a round; a late arrival hears it at the bell instead)
  useEffect(() => {
    if (game !== "chog-fight" || phase !== "betting" || muted || !slot) return;
    const toBell = slot.lockAt - t;
    if (toBell > WALKOUT_CALL_MS || toBell < WALKOUT_CALL_MS - 4_000 || walked.current === slot.slot) return;
    walked.current = slot.slot;
    sfx.walkout();
  }, [game, phase, muted, slot, t]);
  /** your stakes on this round, newest first (a void one, never taken, isn't shown) */
  const myBets = useMemo(
    () => (slot && mine ? mine.bets.filter((b) => b.game === slot.game && b.slot === slot.slot && b.status !== "void").sort((a, b) => b.at - a.at) : []),
    [mine, slot],
  );
  /** what you have on each contestant, biggest first */
  const myPicks = useMemo(() => {
    const by = new Map<number, MyPick>();
    for (const b of myBets) {
      if (!COUNTS.has(b.status)) continue;
      const p = by.get(b.pick) ?? { pick: b.pick, stake: 0, win: 0, done: true, refunded: false, saved: false, boost: { spent: 0, back: 0 } };
      p.stake += b.stake;
      p.win += b.win ?? 0;
      p.done &&= b.status === "settled" || b.status === "refunded";
      p.refunded ||= b.status === "refunded";
      p.saved ||= !!b.saved;
      if (b.boost) p.boost = { spent: p.boost.spent + b.boost.spent, back: p.boost.back + b.boost.back };
      by.set(b.pick, p);
    }
    return [...by.values()].sort((a, b) => b.stake - a.stake || a.pick - b.pick);
  }, [myBets]);
  const backing = useMemo(() => new Set(myBets.filter((b) => HOLDING.has(b.status)).map((b) => b.pick)), [myBets]);
  /** the stakes holding points on `p` this round (each pays on its own: liveRules.winFor) */
  const stakesOn = useCallback((p: number) => myBets.filter((b) => b.pick === p && HOLDING.has(b.status)).map((b) => b.stake), [myBets]);
  /** why a stake on `p` would be refused (the server's limits, checked here first), or null */
  const limitFor = useCallback(
    (p: number, amount: number) => {
      if (p < 0) return null;
      if (!backing.has(p) && backing.size >= LIVE_BETS.maxPicks) return `You already back ${LIVE_BETS.maxPicks}. Add to one of them instead.`;
      const on = myBets.filter((b) => b.pick === p && HOLDING.has(b.status)).reduce((a, b) => a + b.stake, 0);
      if (on + amount > LIVE_BETS.maxPerPick) return `That's over the limit of ${LIVE_BETS.maxPerPick.toLocaleString()} on one pick (you have ${on.toLocaleString()} on it).`;
      if (myBets.length >= LIVE_BETS.maxStakes) return "That's the most bets you can place on one round.";
      // a guest: a try to play, and never more than the pretend points left
      if (guestOn && slot) return stakeRefusal(guest.session, slot.game, liveGuestId(slot.slot), amount);
      return null;
    },
    [backing, myBets, guestOn, guest.session, slot],
  );
  const shownPicks = useMemo(() => myPicks.map((p) => p.pick), [myPicks]);
  // the stage and the call light your pick: the card you're choosing (while you can, if it's backed
  // or you've no bets yet), else the one you have most on
  const shownPick = shownPickOf(choosing, choosingOpen, shownPicks);
  /** ms left to cancel a stake (0: it can't be cancelled any more) */
  const cancelLeft = useCallback((b: LiveBetRecord) => (slot ? cancelLeftOf(b, slot.lockAt, t) : 0), [slot, t]);
  const cancelOpen = myBets.some((b) => cancelLeft(b) > 0);
  // while a cancel button is up, tick fast enough for its countdown and its exact end
  useEffect(() => {
    if (!cancelOpen) return;
    const id = window.setInterval(() => setNow(serverNow()), 200);
    return () => window.clearInterval(id);
  }, [cancelOpen, serverNow]);

  /** choose a card (-1: none); a new choice clears the last message */
  const choose = useCallback((p: number) => {
    setPick(p);
    setMessage(null);
  }, []);

  /* the stage: the lineup while betting; the show from the shared start once revealed */
  useEffect(() => {
    if (!pub) return;
    const { slot: si, reveal: rv } = pub;
    if (!rv) {
      if (shown.current !== null && shown.current !== si.slot) {
        stopSound.current?.();
        stopSound.current = null;
        shown.current = null;
      }
      // anchored once per round: a later clock estimate (a CDN copy's Age is whole seconds) must not move the bell
      const at = performance.now() + (si.lockAt - serverNow());
      if (lockPerf.current?.slot !== si.slot || Math.abs(lockPerf.current.at - at) > 3_000) lockPerf.current = { slot: si.slot, at };
      arenaShow.set({ game: si.game, lineup: pub.lineup, pick: shownPick, picks: shownPicks, round: null, closesAt: lockPerf.current.at });
      return;
    }
    // you won (null: no bets, a spectator)
    const won = shownPicks.length ? shownPicks.includes(rv.winner) : null;
    if (shown.current === si.slot) {
      // your bets can arrive after the show has started (a reload mid-show): the win celebration
      // and the sting follow them. Changed in place: the scenes key their per-round state on the
      // round object (Moncock's hit sparks and KO dust), so a new one would restart them mid-show
      const r = arenaShow.get().round;
      if (r && r.winner === rv.winner) r.won = !!won;
      arenaShow.set({ pick: shownPick, picks: shownPicks });
      stopSound.current?.setWon(won);
      return;
    }
    shown.current = si.slot;
    // Chog Fight's show starts on the bell its walk-outs counted down to (if that's within 3 s of
    // today's estimate); the other shows start off the freshest clock estimate, as always. Never in
    // the future: the reveal means the bell has rung (a start still to come would hold the sound back)
    const nowPerf = performance.now();
    const est = nowPerf - (serverNow() - si.lockAt);
    const bell = si.game === "chog-fight" && lockPerf.current?.slot === si.slot && Math.abs(lockPerf.current.at - est) <= 3_000 ? lockPerf.current.at : est;
    const anchor = Math.min(bell, nowPerf);
    const intoShow = nowPerf - anchor;
    arenaShow.set({
      game: si.game,
      lineup: pub.lineup,
      pick: shownPick,
      picks: shownPicks,
      // performance.now() of the shared start: a late arrival joins the show where everyone is
      round: { script: rv.script, winner: rv.winner, startedAt: anchor, speed: 1, won: !!won },
    });
    stopSound.current?.();
    stopSound.current = intoShow < rv.showMs ? conduct(si.game, rv.script, won, walked.current === si.slot) : null;
    setVerification("checking");
    const v = myBets.find((b) => b.status === "placed" || b.status === "settled") ?? { pick: 0, stake: 100 };
    void verifyRound(
      {
        game: si.game,
        serverSeed: rv.serverSeed,
        serverSeedHash: rv.serverSeedHash,
        clientSeed: rv.clientSeed,
        nonce: rv.nonce,
        pick: v.pick,
        stake: v.stake,
        winner: rv.winner,
        // priced by the round's lock time, as the server and verifyRound price it (not this browser's clock)
        win: settle(pub.lineup, v.pick, v.stake, rv.winner, si.lockAt).win,
      },
      pub.lineup,
    )
      .then(async (x) => {
        // the lineup and odds you bet on re-derive from the commitment, and the show itself (the
        // fight or race you watch) from the same seed
        const lineupOk = JSON.stringify(liveLineup(si.game, si.slot, rv.serverSeedHash)) === JSON.stringify(pub.lineup);
        const sc = await scriptFor(si.game, pub.lineup, rv.winner, rv.serverSeed, rv.clientSeed, rv.nonce, liveScriptVersion(si.game, si.slot));
        setVerification(lineupOk && x.hashOk && x.outcomeOk && JSON.stringify(sc) === JSON.stringify(rv.script) ? "ok" : "fail");
      })
      .catch(() => setVerification("fail"));
  }, [pub, shownPick, shownPicks, myBets, serverNow]);

  /* ── betting ── */
  const bet = useCallback(async () => {
    if (!pub || placing || pick < 0 || pub.reveal) return;
    const t = serverNow();
    if (t >= pub.slot.lockAt - LIVE.clientGraceMs) {
      setMessage("Bets are closed for this round.");
      return;
    }
    const why = limitFor(pick, stake);
    if (why) {
      setMessage(why);
      return;
    }
    // a guest try is stored and whether you're signed in isn't known yet: no bet of either kind
    if (!demoOn() && guestStore.get() !== null && sessionRef.current === undefined) {
      setMessage("One moment: checking whether you're signed in.");
      return;
    }
    const sent = pick;
    /** the card stays chosen while its bet is out; a bet that lands clears it (unless you've tapped another since) */
    const done = () => setPick((p) => (p === sent ? -1 : p));
    unlock();
    sfx.bet();
    setPlacing(true);
    setMessage(null);
    if (guestNow()) {
      // a guest's pretend stake: written to this browser's storage, never sent. The write re-reads
      // storage and re-checks the rules
      const r = guestStore.update((s) => guestLiveBet(s, pub, sent, stake, t, clock.offset));
      setPlacing(false);
      if (r.ok) done();
      else setMessage(r.error);
      return;
    }
    const req = newReq();
    const side = pay.sp ? { sp: true as const } : {};
    const body = { game: pub.slot.game, slot: pub.slot.slot, pick: sent, stake, serverSeedHash: pub.serverSeedHash, req, ...side };
    // optimistic: your bet shows now; the server's answer confirms or undoes it
    const optimistic: LiveBetRecord = { slot: pub.slot.slot, game: pub.slot.game, hash: pub.serverSeedHash, pick: sent, stake, at: t, status: "placing", req, ...side };
    mineV.current++;
    setMine((m) => (m ? { ...m, bets: [optimistic, ...m.bets] } : m));
    if (demoOn()) {
      const d = (demoStore.current ??= { balance: 10_000, bets: [] });
      if (d.balance < stake) setMessage("Not enough pretend points for that stake.");
      else {
        d.balance -= stake;
        const n = d.bets.filter((b) => b.game === optimistic.game && b.slot === optimistic.slot).length;
        d.bets.unshift({ ...optimistic, n, status: "placed" });
        done();
      }
      await loadMine();
      setPlacing(false);
      return;
    }
    let res: Res<LiveBetResponse> | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      res = await get<LiveBetResponse>("/api/games/arena/live/bet", { method: "POST", body: JSON.stringify(body) });
      // no answer, or your previous try still going through: resend the IDENTICAL bet (same
      // request id: the server finishes that one stake; never charged twice)
      if (res.ok || (res.status !== 0 && res.status < 500 && res.err.code !== "busy")) break;
      if (res.err.code === "pending") break;
      await sleep(600 * (attempt + 1));
    }
    setPlacing(false);
    if (res && res.ok) {
      const got = res.data;
      mineV.current++;
      setMine((m) => {
        if (!m) return m;
        // no balance in the answer: take the stake off here (only if this page hadn't already been
        // told about it, i.e. the stake shown is still our own optimistic one)
        const prev = m.bets.find((b) => sameStake(b, got.bet));
        const next = moved(m, got, !!got.bet.sp, prev === optimistic && HOLDING.has(got.bet.status) ? -got.bet.stake : 0);
        return { ...next, bets: [got.bet, ...m.bets.filter((b) => !sameStake(b, got.bet))] };
      });
      done();
      void loadPublic(`mybet-${Date.now()}`);
      return;
    }
    if (res && !res.ok) {
      if (res.status === 401) {
        meAuth.blocked = true;
        meAuth.addr = sessionRef.current ?? null;
        setSignedIn(false);
      }
      setMessage(res.err.error);
      if (res.err.code === "stale") void loadPublic(`stale-${Date.now()}`);
    }
    // reconcile with what the server actually holds
    await loadMine();
  }, [pub, placing, pick, stake, pay.sp, limitFor, serverNow, loadMine, loadPublic, guestNow, guestStore]);

  /** take back one stake (inside its 5 s): the points come straight back */
  const cancel = useCallback(
    async (b: LiveBetRecord) => {
      if (!pub || b.n === undefined || cancelling !== null || cancelLeft(b) <= 0) return;
      const n = b.n;
      /** a cancel that lands clears the card if it's the one you'd chosen */
      const done = () => setPick((p) => (p === b.pick ? -1 : p));
      setCancelling(n);
      setMessage(null);
      buzzSoft();
      if (guestNow()) {
        // a guest's pretend stake comes back here (the last one back: the try isn't used after all)
        const r = guestStore.update((s) => guestLiveCancel(s, b));
        if (r.ok) {
          setMessage(`Bet cancelled. ${b.stake.toLocaleString()} points back.`);
          done();
        } else setMessage(r.error);
        setCancelling(null);
        return;
      }
      if (demoOn()) {
        const d = demoStore.current;
        const x = d?.bets.find((y) => y.game === b.game && y.slot === b.slot && y.n === n && y.status === "placed");
        if (d && x) {
          x.status = "cancelled";
          d.balance += x.stake;
          setMessage(`Bet cancelled. ${x.stake.toLocaleString()} points back.`);
          done();
        }
        await loadMine();
        setCancelling(null);
        return;
      }
      const body = { game: b.game, slot: b.slot, n };
      let res: Res<LiveCancelResponse> | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        res = await get<LiveCancelResponse>("/api/games/arena/live/cancel", { method: "POST", body: JSON.stringify(body) });
        if (res.ok || (res.status !== 0 && res.status < 500 && res.err.code !== "busy")) break;
        if (res.err.code === "pending") break;
        await sleep(400 * (attempt + 1));
      }
      setCancelling(null);
      if (res && res.ok) {
        const got = res.data;
        const same = (y: LiveBetRecord) => y.game === got.bet.game && y.slot === got.bet.slot && y.n === got.bet.n;
        mineV.current++;
        setMine((m) => {
          if (!m) return m;
          // no balance in the answer: give the stake back here (once: only if this page still had it holding)
          const prev = m.bets.find(same);
          const back = (got.bet.status === "cancelled" || got.bet.status === "cancelling") && !!prev && HOLDING.has(prev.status);
          return { ...moved(m, got, !!got.bet.sp, back ? got.bet.stake : 0), bets: m.bets.map((y) => (same(y) ? got.bet : y)) };
        });
        setMessage(`Bet cancelled. ${got.bet.stake.toLocaleString()} ${got.bet.sp ? "sPoints" : "points"} back.`);
        done();
        void loadPublic(`mybet-${Date.now()}`);
        return;
      }
      if (res && !res.ok) {
        if (res.status === 401) {
          meAuth.blocked = true;
          meAuth.addr = sessionRef.current ?? null;
          setSignedIn(false);
        }
        setMessage(res.err.error);
      }
      await loadMine();
    },
    [pub, cancelling, cancelLeft, loadMine, loadPublic, guestNow, guestStore],
  );

  /* ── v0.6: the fight power boost (live/boost.ts) ──
   * Visual only: a boost powers a fighter up on screen for everyone watching; the fight, its winner
   * and every payout were fixed by the seed before the bell. Your own boosts show at once (the
   * server's answer); everyone's arrive with the round, re-read every BOOST.pollMs while a fight
   * with real bettors is on (CDN-shared buckets: a quiet fight isn't re-read at all). */
  /** boosts this page bought or was told about for a round (the CDN's copy of the round can lag them) */
  const [boostSeen, setBoostSeen] = useState<{ game: LiveGame; slot: number; list: LiveBoost[] } | null>(null);
  /** the round's boosts as the show-time poll last read them (only the boosts: the round itself,
   *  its show and the clock estimate are never touched mid-show) */
  const [boostFeed, setBoostFeed] = useState<{ game: LiveGame; slot: number; list: LiveBoost[] } | null>(null);
  /** the fighter being boosted right now (null: none) */
  const [boosting, setBoosting] = useState<number | null>(null);
  const [boostNote, setBoostNote] = useState<{ game: LiveGame; slot: number; ok: boolean; text: string } | null>(null);
  /** the price the server quoted per fighter this round, when it had gone up since the page priced it */
  const [boostFloor, setBoostFloor] = useState<{ game: LiveGame; slot: number; floor: Record<number, number> } | null>(null);
  const atSlot = (x: { game: LiveGame; slot: number } | null) => !!x && !!slot && x.game === slot.game && x.slot === slot.slot;
  /** the name your boosts carry (a shortened wallet; "you" in demo) */
  const myBoostName = demo ? "you" : sessionAddr ? boostName(sessionAddr) : null;
  const seenHere = boostSeen && atSlot(boostSeen) ? boostSeen.list : null;
  const feedHere = boostFeed && atSlot(boostFeed) ? boostFeed.list : null;
  /** this round's boosts, oldest first: the round's, and yours as the server answered */
  const boosts = useMemo(() => (slot && isBoostGame(slot.game) ? mergeBoosts(pub?.boosts, feedHere, seenHere) : []), [slot, pub, feedHere, seenHere]);
  const floorHere = boostFloor && atSlot(boostFloor) ? boostFloor.floor : undefined;
  // demo: your pretend stakes never reach the server, so the pot counts them here
  const potRows = useMemo(
    () => (demo ? [...(pub?.bettors ?? []), ...myPicks.map((p) => ({ name: "you", pick: p.pick, stake: p.stake, at: 0 }))] : (pub?.bettors ?? [])),
    [demo, pub, myPicks],
  );
  /** the boost panel: can you boost, each corner's price, why not */
  const boostView = useMemo(
    () =>
      boostViewOf({
        game,
        names: pub?.lineup.entrants.map((e) => e.name) ?? [],
        now: t,
        lockAt: slot && reveal ? slot.lockAt : null,
        showMs: reveal?.showMs ?? null,
        signedIn,
        guest: guestOn,
        demo,
        balance,
        sp: pay.sp,
        bettors: potRows,
        myBets,
        mine: myBoostName ? boosts.filter((b) => b.name === myBoostName).length : 0,
        floor: floorHere,
      }),
    [game, pub, t, slot, reveal, signedIn, guestOn, demo, balance, pay.sp, potRows, myBets, myBoostName, boosts, floorHere],
  );
  // while a fight with real bettors (or boosts) is on, re-read the round's boosts on shared buckets
  // (the same CDN-cached round everyone asks for; only its boosts are taken)
  const boostPolls = !!pub && !!reveal && isBoostGame(game) && !demo && (pub.bettors.length > 0 || (pub.boosts?.length ?? 0) > 0 || backing.size > 0);
  const pollSlot = slot?.slot ?? -1;
  const pollLock = slot?.lockAt ?? 0;
  const pollShow = reveal?.showMs ?? 0;
  useEffect(() => {
    if (!boostPolls) return;
    const { to } = boostWindow(pollLock, pollShow);
    let stop = false;
    let id = 0;
    const next = () => {
      const at = serverNow();
      if (stop || at >= to + BOOST.pollMs) return;
      // just after each bucket starts, so every viewer asks for the same (CDN-cached) copy
      id = window.setTimeout(async () => {
        if (stop) return;
        if (!document.hidden) {
          const r = await get<LivePublic>(`/api/games/arena/live?game=${game}&k=${encodeURIComponent(`boost-${pollSlot}-${Math.floor(serverNow() / BOOST.pollMs)}`)}`);
          if (!stop && r.ok && r.data.slot.game === game && r.data.slot.slot === pollSlot) setBoostFeed({ game, slot: pollSlot, list: r.data.boosts ?? [] });
        }
        next();
      }, BOOST.pollMs - (at % BOOST.pollMs) + 250);
    };
    next();
    return () => {
      stop = true;
      window.clearTimeout(id);
    };
  }, [boostPolls, game, pollSlot, pollLock, pollShow, serverNow]);
  // the stage's copy (ui/three/boost/store.ts): the scenes and the banner play each boost from it
  useEffect(() => {
    if (!slot || !isBoostGame(slot.game)) return;
    const names = pub?.lineup.entrants.map((e) => e.name) ?? [];
    const fresh = boostStage.set(slot.game, slot.slot, boosts.map((b) => ({ ...b, fighter: names[b.pick] ?? "", mine: !!myBoostName && b.name === myBoostName })), serverNow());
    // the crowd surges as a boost lands
    if (fresh.length && !muted) sfx.ohh(1);
  }, [slot, pub, boosts, myBoostName, muted, serverNow]);
  useEffect(() => () => boostStage.clear(), []);

  /**
   * Boost fighter `p` for `cost` (the price the panel showed: the server refuses with the new one
   * if it has gone up, never charges more). True when the boost is on.
   */
  const boost = useCallback(
    async (p: number, cost: number): Promise<boolean> => {
      if (!pub || !pub.reveal || boosting !== null || !isBoostGame(pub.slot.game)) return false;
      const tag = { game: pub.slot.game, slot: pub.slot.slot };
      const fighter = pub.lineup.entrants[p]?.name ?? `the ${cornerOf(p).toLowerCase()} corner`;
      const say = (ok: boolean, text: string) => setBoostNote({ ...tag, ok, text });
      const add = (list: readonly LiveBoost[]) =>
        setBoostSeen((s) => ({ ...tag, list: mergeBoosts(s && s.game === tag.game && s.slot === tag.slot ? s.list : null, list) }));
      unlock();
      setBoosting(p);
      setBoostNote(null);
      try {
        if (demoOn()) {
          // pretend points: the boost plays on this screen only
          const d = (demoStore.current ??= { balance: 10_000, bets: [] });
          if (d.balance < cost) {
            say(false, "Not enough pretend points for that boost.");
            return false;
          }
          d.balance -= cost;
          (d.boosts ??= []).push({ ...tag, pick: p, cost });
          add([{ name: "you", pick: p, at: serverNow() }]);
          await loadMine();
          say(true, `Boost on: ${fighter} is powered up (−${cost.toLocaleString()} pretend points).`);
          return true;
        }
        if (guestNow()) {
          say(false, "Boosts use real SIMP Points: sign in with your wallet to boost.");
          return false;
        }
        const sp = pay.sp;
        const body = { game: tag.game, slot: tag.slot, pick: p, requestId: newReq(), cost, ...(sp ? { sp: true } : {}) };
        let res: Res<LiveBoostResponse> | null = null;
        for (let attempt = 0; attempt < 4; attempt++) {
          res = await get<LiveBoostResponse>("/api/games/arena/live/boost", { method: "POST", body: JSON.stringify(body) });
          // answered, or refused for good: done. No answer, a debit not yet confirmed ("pending") or
          // your last boost still going through: the IDENTICAL request again (never charged twice)
          if (res.ok || (res.status !== 0 && res.status < 500 && res.err.code !== "busy")) break;
          await sleep(600 * (attempt + 1));
        }
        if (res && res.ok) {
          const got = res.data;
          mineV.current++;
          // no balance in the answer (a retry of one that went through): take the cost off here
          setMine((m) => (m ? moved(m, got, sp, -got.boost.cost) : m));
          add(got.boosts.length ? got.boosts : [got.boost]);
          say(true, `Boost on: ${fighter} is powered up for everyone watching (−${got.boost.cost.toLocaleString()} ${sp ? "sPoints" : "points"}).`);
          return true;
        }
        if (res && !res.ok) {
          const err = res.err;
          if (res.status === 401) {
            meAuth.blocked = true;
            meAuth.addr = sessionRef.current ?? null;
            setSignedIn(false);
          }
          const quoted = err.cost;
          if (err.code === "price" && typeof quoted === "number")
            setBoostFloor((f) => ({ ...tag, floor: { ...(f && f.game === tag.game && f.slot === tag.slot ? f.floor : {}), [p]: quoted } }));
          say(false, err.error);
          // the server sees your stakes or balance differently: look again
          if (err.code === "insufficient" || err.code === "no-stake") void loadMine();
        }
        return false;
      } finally {
        setBoosting(null);
      }
    },
    [pub, boosting, pay.sp, serverNow, loadMine, guestNow],
  );
  const boostMessage = boostNote && atSlot(boostNote) ? { ok: boostNote.ok, text: boostNote.text } : null;

  /* demo: settle your pretend bet when the show ends */
  useEffect(() => {
    if (!demoOn() || !demoStore.current || !pub?.reveal || phase !== "result") return;
    const d = demoStore.current;
    const { slot: si, lineup, reveal: rv } = pub;
    const ours = (b: LiveBetRecord) => b.slot === si.slot && b.game === si.game && b.status === "placed";
    if (!d.bets.some(ours)) return;
    let gain = 0;
    // your pretend boosts pay back as real ones do (live/boost.ts BOOST_BACK); the roll is this page's own
    const boosted = new Map<number, { n: number; spent: number; saved: boolean; told: boolean }>();
    if (boostBackOn(si.game, si.lockAt))
      for (const x of d.boosts ?? []) {
        if (x.game !== si.game || x.slot !== si.slot) continue;
        const e = boosted.get(x.pick) ?? { n: 0, spent: 0, saved: false, told: false };
        boosted.set(x.pick, { ...e, n: e.n + 1, spent: e.spent + x.cost });
      }
    for (const [p, e] of boosted) {
      e.saved = p !== rv.winner && Math.random() < boostChance(e.n);
      if (p === rv.winner || e.saved) gain += e.spent;
    }
    const bets = d.bets.map((b): LiveBetRecord => {
      if (!ours(b)) return b;
      const e = boosted.get(b.pick);
      const w = settle(lineup, b.pick, b.stake, e?.saved ? b.pick : rv.winner, si.lockAt).win;
      gain += w;
      const first = !!e && !e.told;
      if (e) e.told = true;
      return { ...b, status: "settled", win: w, ...(e?.saved ? { saved: true as const } : {}), ...(e && first ? { boost: { spent: e.spent, back: b.pick === rv.winner || e.saved ? e.spent : 0 } } : {}) };
    });
    demoStore.current = { balance: d.balance + gain, bets, boosts: (d.boosts ?? []).filter((x) => x.game !== si.game || x.slot !== si.slot) };
    void Promise.resolve().then(loadMine);
  }, [pub, phase, loadMine]);

  /* guest: settle the pretend stakes once the round's show is over (or from the round before, if
     the guest came back a round later; missed if later still). Nothing is credited: it's shown */
  useEffect(() => {
    if (!guestOn || !pub) return;
    const o = guestLiveOutcome(guest.session, game, pub, phase === "result");
    if (!o) return;
    const at = Date.now();
    guestStore.update((s) => (o === "missed" ? guestLiveMissed(s, game, at) : guestLiveSettle(s, game, o.slot, o.lineup, o.winner, at)));
  }, [guestOn, guest.session, game, pub, phase, guestStore]);
  const guestPh = guestPhase(guest.session);
  const guestRound = guest.session?.round;
  /** this room's guest round is the one on now */
  const guestHere = !!guestRound && guestRound.game === game && !!slot && guestRound.id === liveGuestId(slot.slot);
  /** the guest's result is on screen here right now */
  const guestResultHere = guestOn && guestPh === "settled" && guestHere && phase === "result";
  // the try is over once its result has left the screen: shown here, it stays up until the next round
  // opens; one settled from the round before ends at once
  useEffect(() => {
    if (!guestOn || guestPh !== "settled" || guestResultHere) return;
    const id = window.setTimeout(() => guestStore.update((s) => finishGuestRound(s, Date.now())), 0);
    return () => window.clearTimeout(id);
  }, [guestOn, guestPh, guestResultHere, guestStore]);

  /* who's in the room: everyone's bets as they arrive, one row per bettor and pick */
  const bettors = useMemo(() => {
    type Row = LiveBettor & { house: boolean };
    if (!pub) return { list: [] as Row[], count: 0, players: 0 };
    const since = (now || pub.now) - pub.slot.openAt;
    const rows: Row[] = pub.bettors.map((b) => ({ ...b, house: false }));
    // demo and guest: your pretend bets never reach the server, so count them here (a guest's under
    // their guest name, on their own screen only)
    if (demoOn() || guestOn)
      for (const p of myPicks) {
        const first = myBets.filter((b) => b.pick === p.pick && COUNTS.has(b.status)).reduce((a, b) => Math.min(a, b.at), Infinity);
        rows.push({ name: guestOn && guestName ? guestName : "you", pick: p.pick, stake: p.stake, at: first - pub.slot.openAt, house: false });
      }
    const house: Row[] = pub.bots.filter((b) => b.at <= since).map((b) => ({ name: b.name, pick: b.pick, stake: b.stake, at: b.at, house: true }));
    // players first, so a real bet stays in sight; then the newest
    const list = [...rows, ...house].sort((a, b) => Number(a.house) - Number(b.house) || b.at - a.at);
    const players = new Set(rows.map((b) => b.name)).size;
    return { list, count: players + house.length, players };
  }, [pub, now, myPicks, myBets, guestOn, guestName]);

  /** the guest try as this room sees it */
  const guestView = useMemo(
    () => ({
      /** pretend bets from this browser (a guest try is stored and you're signed out) */
      on: guestOn,
      /** a guest try is stored, the sign-in isn't known yet */
      hold: guestHold,
      session: guest.session,
      phase: guestPh,
      /** a stake can go on this round (no round yet, or this one's under way) */
      canPlay: guestOn && (guestPh === "ready" || (guestPh === "playing" && guestHere)),
      /** the result is up here */
      resultHere: guestResultHere,
    }),
    [guestOn, guestHold, guest.session, guestPh, guestHere, guestResultHere],
  );

  return {
    pub,
    /** the rounds aren't arriving: no connection, or the server isn't answering (null: all well) */
    trouble,
    slot,
    phase,
    now: t,
    reveal,
    mine,
    pay,
    /** what you have of what you're paying with */
    balance,
    myBets,
    myPicks,
    backing,
    stakesOn,
    limitFor,
    cancelLeft,
    cancel,
    cancelling,
    signedIn,
    guest: guestView,
    /** the card you're choosing (-1: none; always -1 once betting is over) */
    pick: choosing,
    /** choose a card (-1: none); clears the last message */
    setPick: choose,
    stake,
    setStake,
    bet,
    placing,
    message,
    verification,
    bettors,
    muted,
    toggleMute,
    /* v0.6: the fight power boost (ui/BoostPanel.tsx shows these; ui/three/boost draws them) */
    /** this round's boosts, oldest first ([] outside a fight's show) */
    boosts,
    /** the boost panel's state: can you boost, each corner's price, why not */
    boostView,
    /** boost fighter p at the price shown (true: it's on) */
    boost,
    /** the fighter being boosted right now (null: none) */
    boosting,
    /** the last boost's outcome on this round (null: none) */
    boostMessage,
  };
}

export type LiveArenaApi = ReturnType<typeof useLiveArena>;
