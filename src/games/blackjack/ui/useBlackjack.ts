"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BET_STEPS, DEFAULT_BET } from "../config";
import type { Action } from "../engine";
import { CLIENT_SEED_RE, randomHex, verifyHand } from "../fair";
import type { BlackjackError, BlackjackState, HandResponse, RecentHand } from "../types";
import { sayTotal, type TableView } from "../view";
import { chipsFor, emitFx, emptyScene, getScene, presentDeal, presentStep, sceneFromView, setScene, T, type TableFx } from "./scene";
import { leave as leaveSound, loadMuted, setMuted as persistMuted, sfx, unlockAudio } from "./sound";
import { celebrate, endCelebration } from "../../shared/bigWinRule";
import { toast } from "@/components/Toast";
import { GUEST_TRIAL, guestCanPlay, guestPhase, guestStoreOf } from "../../shared/guest";
import { endGuestTryAfter, useGuestLock, useGuestSession, useSignedInAs } from "../../shared/useGuest";
import { usePayWith } from "../../shared/PayWith";
import { NO_PURSE, amountIn, answered, purseOf, spent, type Purse } from "../../shared/purse";
import { guestBlackjack } from "./guestBlackjack";

/**
 * All of 21's client logic, with no opinion about how the table is drawn.
 * The money path (state, deal, moves, retries, seeds, browser-side
 * verification) talks to the server; every answer becomes a timed scene
 * (scene.ts) that the DOM table and the 3D table both draw. The hook waits on
 * its own clock for the cards to land, never on a renderer.
 */

export type Status = "loading" | "signedOut" | "ready" | "error";
export type Verification = "none" | "checking" | "ok" | "fail";
type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; err: BlackjackError };

const RETRY_DELAY_MS = 450;
/** "busy" is another request of this wallet still going (its lock lasts 8 s at most): wait it out */
const BUSY_DELAYS_MS = [450, 1200, 2500, 4000];
/** how soon to ask again when the table isn't known: a little later each time */
export const resyncDelay = (tries: number) => Math.min(10_000, Math.round(1500 * 1.5 ** Math.min(tries, 6)));
const MAX_PRESENT_MS = 15000;
const BET_KEY = "simp-21-bet";

export const fmt = (n: number) => n.toLocaleString("en-US");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const newSeed = () => randomHex(8);

const LINES = {
  idle: "Place your bet. The dealer is ready.",
  dealing: "Dealing…",
  blackjack: ["Blackjack. The table bows.", "Blackjack. It pays 3 to 2."],
  win: ["You win. Points for the faithful.", "You win. The dealer pays."],
  dealerBust: ["The dealer busts. You win."],
  push: ["Push. Your points come back."],
  square: ["One hand won, one lost. You break even."],
  lose: ["The dealer wins this hand.", "Not this time. Devotion is a long game."],
  bust: ["Bust. The dealer wins."],
  dealerBJ: ["The dealer has blackjack."],
  breather: ["Not this time. Taking a break is always a good move."],
} as const;
const OFFLINE_LINE = "Lost the connection. Checking the table again…";
const OVER_LINE = "That hand is over. Your points are up to date.";
/** "That hand is over: you got 100 back on 50." */
const overLine = (r: RecentHand) => `That hand is over: you got ${fmt(r.returned)} back on ${fmt(r.staked)}.`;

/** a request that hangs this long is treated as lost (and, for a move, sent once more: the server dedupes it) */
const REQUEST_TIMEOUT_MS = 15000;

async function api<T>(url: string, body?: unknown): Promise<ApiResult<T>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    // an answer cut off half way is a lost answer (the catch below), never an empty "ok"
    const data = r.ok ? await r.json() : await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, data: data as T };
    return { ok: false, status: r.status, err: { code: "server", error: "Something went wrong. Try again in a moment.", ...(data as object) } as BlackjackError };
  } catch {
    return { ok: false, status: 0, err: { code: "server", error: "You seem to be offline. Check your connection and try again." } };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The identical request again on a lost answer or 5xx (once), or while the server is busy (a few
 * times): the server answers a repeat with the same result, so a hand is never charged twice.
 */
async function send<T>(url: string, body: unknown): Promise<ApiResult<T>> {
  let r = await api<T>(url, body);
  if (!r.ok && (r.status === 0 || r.status >= 500)) {
    await sleep(RETRY_DELAY_MS);
    r = await api<T>(url, body);
  }
  for (const wait of BUSY_DELAYS_MS) {
    if (r.ok || r.err.code !== "busy") break;
    await sleep(wait);
    r = await api<T>(url, body);
  }
  return r;
}

function readBet(): number {
  try {
    const v = Number(localStorage.getItem(BET_KEY));
    if (BET_STEPS.includes(v)) return v;
  } catch {}
  return DEFAULT_BET;
}

/** what the hand's result reads as, for the voice line and the 3D table's reaction */
function verdict(t: TableView): { line: readonly string[]; fx: TableFx["kind"]; net: number } {
  const net = (t.returned ?? 0) - t.staked;
  const outs = t.hands.map((h) => h.outcome);
  if (outs.includes("blackjack")) return { line: LINES.blackjack, fx: "blackjack", net };
  const dealerBJ = t.dealer.cards.length === 2 && t.dealer.total === 21 && t.hands.length === 1 && t.hands[0].cards.length === 2;
  if (outs.every((o) => o === "lose")) {
    if (dealerBJ) return { line: LINES.dealerBJ, fx: "lose", net };
    if (t.hands.every((h) => h.total > 21)) return { line: LINES.bust, fx: "bust", net };
    return { line: LINES.lose, fx: "lose", net };
  }
  if (outs.every((o) => o === "push")) return { line: LINES.push, fx: "push", net };
  if (net === 0) return { line: LINES.square, fx: "push", net };
  if (net > 0) return { line: t.dealer.total > 21 ? LINES.dealerBust : LINES.win, fx: "win", net };
  if (net === 0) return { line: LINES.push, fx: "push", net };
  return { line: LINES.lose, fx: "lose", net };
}

export type BlackjackApi = ReturnType<typeof useBlackjack>;

export function useBlackjack() {
  const alive = useRef(true);
  const busyRef = useRef(false);
  const lineTurn = useRef(0);
  const losses = useRef(0);
  /** hands whose hand number didn't match the commitment: they never verify */
  const nonceMismatch = useRef(new Set<string>());

  const [status, setStatus] = useState<Status>("loading");
  const [purse, setPurse] = useState<Purse>(NO_PURSE);
  const [serverPurse, setServerPurse] = useState<Purse>(NO_PURSE);
  const [hash, setHash] = useState<string | null>(null);
  /** the hand number committed with `hash` (sent back with the deal; the server can't re-pick it) */
  const [nonce, setNonce] = useState<number | null>(null);
  const [recent, setRecent] = useState<RecentHand[]>([]);
  const [bet, setBet] = useState(DEFAULT_BET);
  const [clientSeed, setClientSeed] = useState("");
  const [muted, setMutedState] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [busy, setBusy] = useState(false);
  /** the hand as the player currently sees it (updated once its cards have landed) */
  const [hand, setHand] = useState<HandResponse | null>(null);
  /** the same for callbacks that outlive a render */
  const handRef = useRef<HandResponse | null>(null);
  const show = useCallback((h: HandResponse | null) => {
    handRef.current = h;
    setHand(h);
  }, []);
  /** counts deals, moves and changes of seat: a state answer asked for before one of them is out of date */
  const turnRef = useRef(0);
  const statusRef = useRef<Status>("loading");
  /** the server may know something this page doesn't (a lost answer, a busy table): ask until it says */
  const behindRef = useRef(false);
  const [behind, setBehindState] = useState(false);
  const [tries, setTries] = useState(0);
  const setBehind = useCallback((v: boolean) => {
    behindRef.current = v;
    setBehindState(v);
    if (!v) setTries(0);
  }, []);
  /** the seed of a deal whose answer never came */
  const lostDeal = useRef<string | null>(null);
  const [say, setSay] = useState<string>(LINES.idle);
  const [banner, setBanner] = useState<{ title: string; amount: number; key: number } | null>(null);
  const [lastHand, setLastHand] = useState<HandResponse | null>(null);
  const [verification, setVerification] = useState<Verification>("none");
  /** the last settled hand's result, for the plaque ("+150", "−50", "push") */
  const [lastNet, setLastNet] = useState<number | null>(null);

  /**
   * Guest mode (games/shared/guest.ts): the server says signed out and a guest try is started (or
   * its hand is under way here), so the table runs here (./guestBlackjack) for pretend points;
   * nothing is sent. Each try is one hand, doubles and splits included, over once its result has
   * been on screen (`guestShowing` until then).
   */
  const guest = useGuestSession("blackjack");
  const guestApi = useMemo(() => guestBlackjack(guestStoreOf("blackjack")), []);
  const guestRef = useRef(false);
  const [guestMode, setGuestMode] = useState(false);
  const [guestShowing, setGuestShowing] = useState(false);
  const guestUnlock = useRef<(() => void) | null>(null);
  useGuestLock("blackjack", guest, guestShowing);
  useEffect(() => () => guestUnlock.current?.(), []);
  /** a guest's hand is over and its result has been on screen for `ms` (and the hold): on to the next try, or the locked card */
  const guestAfter = (ms: number) => {
    if (!guestRef.current) return;
    guestUnlock.current?.();
    guestUnlock.current = endGuestTryAfter("blackjack", ms + GUEST_TRIAL.resultHoldMs, (s) => {
      if (!alive.current) return;
      setGuestShowing(false);
      // the next try starts with the full pretend points
      if (s && guestPhase(s) === "ready") {
        setPurse(purseOf(s));
        setServerPurse(purseOf(s));
      }
    });
  };

  const pick = (set: readonly string[]) => set[lineTurn.current++ % set.length];
  const quick = () => reduceMotionRef.current;
  const reduceMotionRef = useRef(false);

  // ── boot ──────────────────────────────────────────────────────────────────
  useEffect(() => {
    alive.current = true;
    // a remount (or a hot reload in dev) abandons anything that was in flight
    busyRef.current = false;
    /* eslint-disable react-hooks/set-state-in-effect -- one-time hydration of browser-only prefs */
    setMutedState(loadMuted());
    setBet(readBet());
    setClientSeed(newSeed());
    /* eslint-enable react-hooks/set-state-in-effect */
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMq = () => {
      reduceMotionRef.current = mq.matches;
      setReduceMotion(mq.matches);
    };
    onMq();
    mq.addEventListener("change", onMq);
    return () => {
      alive.current = false;
      leaveSound();
      mq.removeEventListener("change", onMq);
    };
  }, []);

  /** the felt is cleared of a hand this page can't play any more (settled elsewhere, or signed out) */
  const clearTable = useCallback(() => {
    setScene({ ...emptyScene(), round: getScene().round });
    show(null);
    setBanner(null);
  }, [show]);

  /**
   * What the server says is true now. `force`: asked from inside a deal or a move, which may redraw
   * the table; any other answer leaves a table with a request in flight alone.
   */
  const loadState = useCallback(async (force = false) => {
    const turn = turnRef.current;
    const asGuest = guestRef.current;
    const r = asGuest ? await guestApi.state() : await api<BlackjackState>("/api/games/blackjack/state");
    if (!alive.current || turn !== turnRef.current || asGuest !== guestRef.current) return;
    if (r.ok) {
      const free = force || !busyRef.current;
      setPurse(purseOf(r.data));
      setServerPurse(purseOf(r.data));
      setHash(r.data.serverSeedHash);
      setNonce(r.data.nonce);
      setRecent(r.data.recent);
      setStatus("ready");
      if (!free) return;
      const mine = handRef.current;
      if (r.data.hand) {
        // back mid-hand: the table as it stands, nothing re-dealt
        setScene(sceneFromView(r.data.hand.table, getScene().round + 1));
        show(r.data.hand);
        setLastNet(null);
        setSay(turnLine(r.data.hand.table));
        lostDeal.current = null;
        setBehind(false);
      } else if (r.data.serverSeedHash) {
        // no hand on the server. One still on the felt, or one whose deal got no answer, has been settled
        const rec = r.data.recent.find((x) => (mine?.table.phase === "player" ? x.handId === mine.handId : x.clientSeed === lostDeal.current));
        if (mine?.table.phase === "player") clearTable();
        if (mine?.table.phase === "player" || rec) {
          setLastNet(rec ? rec.returned - rec.staked : null);
          setSay(rec ? overLine(rec) : OVER_LINE);
        } else if (behindRef.current) setSay(LINES.idle);
        lostDeal.current = null;
        setBehind(false);
      } else setBehind(true); // a hand is there but the server is still on it: ask again shortly
    } else if (r.status === 401) {
      clearTable();
      setBehind(false);
      setStatus("signedOut");
    } else if (statusRef.current === "ready") {
      // a table already open stays open: the hand is safe on the server, and this asks again by itself
      setSay(OFFLINE_LINE);
      setBehind(true);
    } else setStatus("error");
  }, [guestApi, show, setBehind, clearTable]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    void loadState(); // fetch on mount
  }, [loadState]);

  // signed out, and a guest try that can still deal here (or a guest hand to finish): switch to
  // the local table (no request); a hand under way comes back as it stood, like the server's
  useEffect(() => {
    if (status !== "signedOut" || guestRef.current || !guestCanPlay(guest, "blackjack")) return;
    guestRef.current = true;
    turnRef.current++;
    /* eslint-disable react-hooks/set-state-in-effect -- entering guest mode once the server has said signed out */
    clearTable(); // a signed-in hand stays on the server, never at the guest's table
    setGuestMode(true);
    if (guestPhase(guest) === "playing") setGuestShowing(true);
    void loadState();
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [status, guest, loadState, clearTable]);

  // signed in from this page (the menu's sign-in) after /state said signed out: back to the real
  // table, guest try or not (real points from here; the guest try stays used or unused as it was)
  const signedInAs = useSignedInAs();
  useEffect(() => {
    if (!signedInAs || (status !== "signedOut" && !guestRef.current)) return;
    guestRef.current = false;
    turnRef.current++;
    clearTable();
    setGuestMode(false);
    setGuestShowing(false);
    // a guest's pretend hand is not this wallet's last one
    setLastHand(null);
    setLastNet(null);
    void loadState();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new sign-in moves it
  }, [signedInAs]);

  useEffect(() => {
    if (status !== "error") return;
    const t = setInterval(() => void loadState(), 20000);
    return () => clearInterval(t);
  }, [status, loadState]);

  // no commitment and no hand (a hand is settling on the server), or behind: look again shortly
  const live = hand?.table.phase === "player";
  useEffect(() => {
    if (status !== "ready" || busy || !(behind || (hash === null && !live))) return;
    const t = setTimeout(() => {
      const next = () => alive.current && setTries((n) => n + 1);
      if (document.hidden) next();
      else void loadState().then(next);
    }, resyncDelay(tries));
    return () => clearTimeout(t);
  }, [status, hash, live, busy, behind, tries, loadState]);

  // back in view or back online with a hand open: it may have moved (another tab, a sleeping phone)
  useEffect(() => {
    const back = () => {
      if (document.hidden || busyRef.current || guestRef.current || statusRef.current !== "ready") return;
      if (behindRef.current || handRef.current?.table.phase === "player") void loadState();
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [loadState]);

  const changeBet = (dir: 1 | -1) => {
    if (busyRef.current || live) return;
    const i = BET_STEPS.indexOf(bet);
    const next = BET_STEPS[Math.min(BET_STEPS.length - 1, Math.max(0, i + dir))];
    if (next === bet) return;
    setBet(next);
    try {
      localStorage.setItem(BET_KEY, String(next));
    } catch {}
    unlockAudio();
    sfx.press();
  };

  const toggleMute = () => {
    const m = !muted;
    setMutedState(m);
    persistMuted(m);
    if (!m) unlockAudio();
  };

  // ── presenting an answer ──────────────────────────────────────────────────
  /** queue the sounds for what the new scene brings, then wait for the last card to land */
  const present = async (next: ReturnType<typeof presentDeal>, before: ReturnType<typeof getScene>) => {
    const now = performance.now();
    setScene(next.scene);
    const known = new Set(before.cards.map((c) => c.key));
    for (const c of next.scene.cards) {
      if (!known.has(c.key)) sfx.card(c.at - now + T.flight * 0.85);
      if (c.flipAt !== null) sfx.flip(c.flipAt - now + T.flip * 0.5);
    }
    const knownStacks = new Set(before.stacks.map((s) => s.key));
    for (const s of next.scene.stacks) if (!knownStacks.has(s.key)) sfx.chips(s.at - now + T.chipFlight * 0.8, chipsFor(s.amount).length);
    await sleep(Math.min(MAX_PRESENT_MS, Math.max(0, next.doneAt - now)));
  };

  const settleHand = (h: HandResponse) => {
    const t = h.table;
    const v = verdict(t);
    setLastNet(v.net);
    setLastHand(h);
    setServerPurse((p) => answered(p, h));
    setPurse((p) => answered(p, h));
    setHash(h.nextServerSeedHash ?? null);
    setNonce(h.nextNonce ?? null);
    if (h.nextServerSeedHash === null || h.balance === null) void loadState();
    if (h.creditPending) toast.warn("Win recorded", "Your points are queued and will arrive shortly.");
    losses.current = v.net < 0 ? losses.current + 1 : 0;
    setSay(pick(losses.current > 0 && losses.current % 8 === 0 ? LINES.breather : v.line));
    // the room reacts to the round (hand -1: the camera); each hand's felt to its own result
    const now = performance.now();
    emitFx({ kind: v.fx, hand: -1, at: now });
    t.hands.forEach((h, i) => {
      const kind: TableFx["kind"] = h.outcome === "blackjack" ? "blackjack" : h.outcome === "win" ? "win" : h.outcome === "push" ? "push" : h.total > 21 ? "bust" : "lose";
      emitFx({ kind, hand: i, at: now });
    });
    if (v.fx === "blackjack") sfx.blackjack();
    else if (v.fx === "win") sfx.win();
    else if (v.fx === "push") sfx.push();
    else if (t.hands.every((h) => h.total > 21)) sfx.bust();
    else sfx.lose();
    celebrate(t.staked, t.returned ?? 0);
    const bannered = v.net > 0 && (v.fx === "blackjack" || v.net >= t.bet * 2);
    if (bannered) {
      const key = Date.now();
      setBanner({ title: v.fx === "blackjack" ? "Blackjack" : "The table pays", amount: v.net, key });
      // only clear this banner: a quick next hand may already show its own
      setTimeout(() => alive.current && setBanner((b) => (b?.key === key ? null : b)), 3200);
    }
    // a guest's hand: its result is on the table now; the try is over once it has been seen
    guestAfter(bannered ? 3200 : 0);
    if (h.serverSeed && h.actions) {
      setRecent((prev) =>
        [
          {
            handId: h.handId,
            at: Date.now(),
            bet: h.bet,
            staked: t.staked,
            returned: t.returned ?? 0,
            nonce: h.nonce,
            clientSeed: h.clientSeed,
            serverSeed: h.serverSeed!,
            serverSeedHash: h.serverSeedHash,
            actions: h.actions!,
            hands: t.hands.map((x) => x.cards),
            dealer: t.dealer.cards as string[],
          },
          ...prev.filter((p) => p.handId !== h.handId),
        ].slice(0, 20),
      );
      setVerification("checking");
      verifyHand({
        serverSeed: h.serverSeed,
        serverSeedHash: h.serverSeedHash,
        clientSeed: h.clientSeed,
        nonce: h.nonce,
        bet: h.bet,
        actions: h.actions,
        hands: t.hands.map((x) => x.cards),
        dealer: t.dealer.cards as string[],
        totalReturn: t.returned ?? -1,
      })
        .then((r) => alive.current && setVerification(r.hashOk && r.outcomeOk && !nonceMismatch.current.has(h.handId) ? "ok" : "fail"))
        .catch(() => alive.current && setVerification("fail"));
    }
  };

  /** show whatever the server says is true now (after a refused or crossed request) */
  const adopt = async (h: HandResponse | null | undefined) => {
    if (!h) {
      await loadState(true);
      return;
    }
    const before = getScene();
    if (hand && hand.handId === h.handId) await present(presentStep(before, hand.table, h.table, performance.now(), quick()), before);
    else setScene(sceneFromView(h.table, before.round + 1));
    show(h);
    if (h.table.phase === "done") settleHand(h);
    else setSay(turnLine(h.table));
  };

  /**
   * Points or sPoints (games/shared/PayWith.tsx). A hand under way stays on the balance it was dealt
   * on (doubles and splits too); the choice is for the next deal.
   */
  const choice = usePayWith(status === "ready" ? serverPurse : null, guestMode);
  const handSp = live && !!hand?.sp;
  const pay = live ? { ...choice, sp: handSp, offer: choice.offer || handSp } : choice;
  const balance = amountIn(purse, pay.sp);
  const serverBalance = amountIn(serverPurse, pay.sp);
  const canAfford = serverBalance >= bet;
  const seedValid = CLIENT_SEED_RE.test(clientSeed);
  /** a guest with a try to play (the last one's result has been seen) */
  const guestReady = !guestMode || guestPhase(guest) === "ready";
  const canDeal = status === "ready" && !busy && !live && !!hash && nonce !== null && canAfford && seedValid && guestReady;

  // ── deal ──────────────────────────────────────────────────────────────────
  const deal = async () => {
    if (busyRef.current || !canDeal || !hash || nonce === null) return;
    // a guest: storage as it is now
    if (guestRef.current && guestPhase(guestStoreOf("blackjack").get()) !== "ready") return;
    busyRef.current = true;
    turnRef.current++;
    setBusy(true);
    setBehind(false);
    lostDeal.current = null;
    if (guestRef.current) setGuestShowing(true);
    // whatever happens (a thrown error, a remount mid-hand), the table never stays locked
    let failed = false;
    try {
      unlockAudio();
      endCelebration();
      setBanner(null);
      setLastNet(null);
      setSay(LINES.dealing);
      const before = serverPurse;
      const sp = pay.sp;
      setPurse(spent(before, bet, sp));
      const seedNow = clientSeed;
      setClientSeed(newSeed());
      let sentNonce = nonce;
      let sentSeed = seedNow;
      // a guest's hand is dealt here, by the local table (nothing sent)
      const dealOn = (seed: string, h: string, n: number) =>
        guestRef.current ? guestApi.deal(bet, seed, h, n) : send<HandResponse>("/api/games/blackjack/deal", { bet, clientSeed: seed, serverSeedHash: h, nonce: n, ...(sp ? { sp: true } : {}) });
      let r = await dealOn(seedNow, hash, nonce);
      if (!r.ok && r.err.code === "stale-commit" && r.err.serverSeedHash && typeof r.err.nonce === "number") {
        sentNonce = r.err.nonce;
        sentSeed = newSeed();
        r = await dealOn(sentSeed, r.err.serverSeedHash, r.err.nonce);
      }
      if (!alive.current) return;
      if (!r.ok) {
        setPurse(before);
        sfx.error();
        // no answer, or one that doesn't say: the hand may have been dealt, so find out
        if (r.status === 0 || r.status >= 500) {
          lostDeal.current = sentSeed;
          setBehind(true);
        }
        if (r.status === 401) setStatus("signedOut");
        else if (r.err.code === "hand-live" && r.err.hand) await adopt(r.err.hand);
        else void loadState();
        if (r.err.code === "insufficient") setSay(sp ? "Not enough sPoints for that bet. Lower it, or switch to Points." : "Not enough points for that bet. Lower it, or earn more in the portal.");
        else if (r.err.code !== "hand-live") {
          setSay(LINES.idle);
          toast.bad("The hand wasn’t dealt", r.err.error);
        }
        if (r.err.code !== "hand-live") setGuestShowing(false);
        busyRef.current = false;
        setBusy(false);
        return;
      }
      const h = r.data;
      // the hand must use the hand number that was committed with the hash
      if (h.nonce !== sentNonce) {
        console.error("[21] the hand came back with a different hand number", h.nonce, sentNonce);
        nonceMismatch.current.add(h.handId);
      }
      setServerPurse((p) => answered(p, h));
      setHash(null);
      setNonce(null);
      const sceneBefore = getScene();
      await present(presentDeal(sceneBefore, h.table, performance.now(), quick()), sceneBefore);
      if (!alive.current) return;
      show(h);
      if (h.table.phase === "done") settleHand(h);
      else setSay(turnLine(h.table));
      busyRef.current = false;
      setBusy(false);
    } catch (e) {
      console.error("[21] deal failed", e);
      failed = true;
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
      // after a thrown error, ask the server what is true (with the table unlocked, so it can redraw it)
      if (failed && alive.current) void loadState();
    }
  };

  // ── a move ────────────────────────────────────────────────────────────────
  const move = async (action: Action) => {
    if (busyRef.current || !hand || hand.table.phase !== "player" || !hand.table.legal[action]) return;
    const cost = action === "double" ? hand.table.hands[hand.table.active].bet : action === "split" ? hand.bet : 0;
    const unit = pay.sp ? "sPoints" : "points";
    if (cost > serverBalance) {
      setSay(`Not enough ${unit} to ${action}.`);
      return;
    }
    busyRef.current = true;
    turnRef.current++;
    setBusy(true);
    setBehind(false);
    // a guest's hand on this page: its result is shown here, so the try ends after it (not before)
    if (guestRef.current) setGuestShowing(true);
    let failed = false;
    try {
      unlockAudio();
      if (cost) setPurse(spent(serverPurse, cost, pay.sp));
      const r = guestRef.current
        ? await guestApi.action(hand.handId, hand.table.seq, action)
        : await send<HandResponse>("/api/games/blackjack/action", { handId: hand.handId, seq: hand.table.seq, action });
      if (!alive.current) return;
      if (!r.ok) {
        setPurse(serverPurse);
        sfx.error();
        if (r.status === 0 || r.status >= 500 || r.err.code === "busy") setBehind(true);
        if (r.status === 401) {
          clearTable();
          setStatus("signedOut");
          toast.warn("Signed out", "Your hand waits for you. Sign in to finish it.");
        } else if (r.err.hand !== undefined) await adopt(r.err.hand);
        else void loadState();
        if (r.err.code === "insufficient") setSay(`Not enough ${unit} to ${action}.`);
        else if (r.err.code !== "stale-seq" && r.status !== 401) toast.bad("That move didn’t go through", r.err.error);
        busyRef.current = false;
        setBusy(false);
        return;
      }
      const h = r.data;
      setServerPurse((p) => answered(p, h));
      const sceneBefore = getScene();
      await present(presentStep(sceneBefore, hand.table, h.table, performance.now(), quick()), sceneBefore);
      if (!alive.current) return;
      show(h);
      if (h.table.phase === "done") settleHand(h);
      else setSay(turnLine(h.table));
      busyRef.current = false;
      setBusy(false);
    } catch (e) {
      console.error("[21] move failed", e);
      failed = true;
    } finally {
      busyRef.current = false;
      if (alive.current) setBusy(false);
      // after a thrown error, ask the server what is true (with the table unlocked, so it can redraw it)
      if (failed && alive.current) void loadState();
    }
  };

  const legal = live && !busy ? hand!.table.legal : { hit: false, stand: false, double: false, split: false };
  const doubleCost = live ? hand!.table.hands[hand!.table.active]?.bet ?? 0 : 0;

  return {
    // signed out with a guest try that can play here: "loading" for the moment it takes to switch
    status: status === "signedOut" && guestCanPlay(guest, "blackjack") ? ("loading" as const) : status,
    /** the guest try (games/shared/guest.ts): `mode` the table runs locally; `showing` this page's hand is still on screen */
    guest: { mode: guestMode, session: guest, phase: guestPhase(guest), showing: guestShowing },
    balance,
    serverBalance,
    pay,
    /** both balances, as the server last said */
    purse: serverPurse,
    bet,
    hash,
    nonce,
    recent,
    clientSeed,
    seedValid,
    muted,
    reduceMotion,
    busy,
    hand,
    live,
    legal,
    canDouble: legal.double && serverBalance >= doubleCost,
    canSplit: legal.split && serverBalance >= (hand?.bet ?? Infinity),
    canAfford,
    canDeal,
    say,
    banner,
    lastHand,
    lastNet,
    verification,
    deal,
    move,
    changeBet,
    toggleMute,
    setClientSeed,
    newClientSeed: () => setClientSeed(newSeed()),
    retry: () => {
      statusRef.current = "loading";
      setStatus("loading");
      void loadState();
    },
  };
}

/** "You have soft 17 against the dealer’s 6." */
export function turnLine(t: TableView): string {
  const h = t.hands[t.active] ?? t.hands[0];
  const yours = sayTotal(h.total, h.soft, h.cards.length);
  const which = t.hands.length > 1 ? (t.active === 0 ? "First hand: " : "Second hand: ") : "";
  return `${which}${which ? "you" : "You"} have ${yours}. The dealer shows ${t.dealer.cards[0]?.[0] === "A" ? "an ace" : t.dealer.total}.`;
}
