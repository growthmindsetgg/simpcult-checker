"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_BET } from "../config";
import { settle } from "../engine";
import { scriptFor, verifyRound } from "../fair";
import { LIVE, LIVE_BETS, liveLineup, liveScriptVersion, phaseAt, type LiveGame, type LivePhase } from "../live/schedule";
import type { LiveBetRecord, LiveBetResponse, LiveCancelResponse, LiveError, LiveMine, LivePublic } from "../live/types";
import { arenaShow } from "./showStore";
import { conduct } from "./conductor";
import { ENTRANCE } from "./three/chog/entrance";
import { demoOn } from "./demo";
import { loadMuted, setMuted as persistMuted, sfx, unlock } from "./sound";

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
 * show for results, once when the next round opens), and starts the show at the shared moment, so
 * a viewer who arrives mid-fight joins it where everyone else is.
 *
 * Bets are optimistic: a stake shows at once, the server's answer reconciles it (a refusal
 * takes it back with the reason; a pending debit shows as pending until settlement decides). A
 * wallet backs up to LIVE_BETS.maxPicks contestants a round and can add to any of them until
 * betting closes; each stake can be cancelled for LIVE_BETS.cancelMs after it's placed, never in
 * the last LIVE_BETS.cancelCutoffMs before the off.
 */

export type Verification = "none" | "checking" | "ok" | "fail";
type Res<T> = { ok: true; data: T; age: number } | { ok: false; status: number; err: LiveError };

/** when Chog Fight's walk-out call plays, before the bell: the entrance's sting (ENTRANCE.windowMs − ENTRANCE.stingAt) */
const WALKOUT_CALL_MS = ENTRANCE.windowMs - ENTRANCE.stingAt;
/** the bettors list refreshes this often while betting (the bots arrive on the client's own clock) */
const POLL_BETTING_MS = 30_000;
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
export type MyPick = { pick: number; stake: number; win: number; done: boolean; refunded: boolean };

async function get<T>(url: string, init?: RequestInit): Promise<Res<T>> {
  try {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000), headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    const data = await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, data: data as T, age: Number(r.headers.get("age") ?? 0) || 0 };
    return { ok: false, status: r.status, err: { code: "server", error: "something went wrong", ...(data as object) } as LiveError };
  } catch {
    return { ok: false, status: 0, err: { code: "server", error: "you look offline. check your connection." } };
  }
}

/** demo mode's pretend wallet, shared by the three games' rooms (switching games keeps it) */
const demoStore: { current: { balance: number; bets: LiveBetRecord[] } | null } = { current: null };

export function useLiveArena(game: LiveGame) {
  const [pub, setPub] = useState<LivePublic | null>(null);
  const [mine, setMine] = useState<LiveMine | null>(null);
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
  const offset = useRef(0);
  const lastSlot = useRef<number | null>(null);
  const shown = useRef<number | null>(null);
  const stopSound = useRef<(() => void) | null>(null);
  /** performance.now() of the open round's lock, as first worked out while betting: the show starts on the same instant (no jump from the walk-outs into the fight) */
  const lockPerf = useRef<{ slot: number; at: number } | null>(null);
  /** the round whose walk-out call has played (Chog Fight's pre-show) */
  const walked = useRef<number | null>(null);

  const serverNow = useCallback(() => Date.now() + offset.current, []);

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
    };
  }, []);
  const toggleMute = useCallback(() => {
    setMutedState((m) => {
      persistMuted(!m);
      if (m) unlock();
      return !m;
    });
  }, []);

  /* ── the public round ── */
  const loadPublic = useCallback(async (key: string) => {
    const t0 = Date.now();
    const r = await get<LivePublic>(`/api/games/arena/live?game=${game}&k=${encodeURIComponent(key)}`);
    if (!r.ok) return null;
    // the CDN may hand back a copy a few seconds old: its Age corrects the server's `now`
    offset.current = r.data.now + r.age * 1000 + (Date.now() - t0) / 2 - Date.now();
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
      setSignedIn(true);
      setMine({ now: serverNow(), balance: demoStore.current.balance, bets: [...demoStore.current.bets] });
      return;
    }
    const r = await get<LiveMine>("/api/games/arena/live/me", { cache: "no-store" });
    if (r.ok) {
      setSignedIn(true);
      setMine(r.data);
    } else if (r.status === 401) setSignedIn(false);
  }, [serverNow]);

  useEffect(() => {
    void Promise.resolve().then(loadMine);
  }, [loadMine]);

  /* the fetch schedule: while betting, every few seconds; then the reveal, the results, the next round */
  useEffect(() => {
    let stop = false;
    void (async () => {
      let p = await loadPublic("first");
      while (!stop) {
        const t = serverNow();
        if (!p) {
          await sleep(4_000);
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
        await sleep(Math.max(200, wait));
        if (stop) return;
        const was = p;
        p = (await loadPublic(key)) ?? p;
        // the round just settled, or a new one opened: your balance and bets moved
        if (p.slot.slot !== was.slot.slot || (p.results && !was.results)) void loadMine();
      }
    })();
    return () => {
      stop = true;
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
      const p = by.get(b.pick) ?? { pick: b.pick, stake: 0, win: 0, done: true, refunded: false };
      p.stake += b.stake;
      p.win += b.win ?? 0;
      p.done &&= b.status === "settled" || b.status === "refunded";
      p.refunded ||= b.status === "refunded";
      by.set(b.pick, p);
    }
    return [...by.values()].sort((a, b) => b.stake - a.stake || a.pick - b.pick);
  }, [myBets]);
  const backing = useMemo(() => new Set(myBets.filter((b) => HOLDING.has(b.status)).map((b) => b.pick)), [myBets]);
  /** why a stake on `p` would be refused (the server's limits, checked here first), or null */
  const limitFor = useCallback(
    (p: number, amount: number) => {
      if (p < 0) return null;
      if (!backing.has(p) && backing.size >= LIVE_BETS.maxPicks) return `you back ${LIVE_BETS.maxPicks} already. add to one of them.`;
      const on = myBets.filter((b) => b.pick === p && HOLDING.has(b.status)).reduce((a, b) => a + b.stake, 0);
      if (on + amount > LIVE_BETS.maxPerPick) return `that's over ${LIVE_BETS.maxPerPick.toLocaleString()} on one pick (you have ${on.toLocaleString()} on it).`;
      if (myBets.length >= LIVE_BETS.maxStakes) return "that's the most bets you can place on one round.";
      return null;
    },
    [backing, myBets],
  );
  // the stage lights your pick: the one you're choosing, else the one you have most on
  const shownPick = pick >= 0 ? pick : (myPicks[0]?.pick ?? -1);
  const shownPicks = useMemo(() => myPicks.map((p) => p.pick), [myPicks]);
  /** ms left to cancel a stake (0: it can't be cancelled any more) */
  const cancelLeft = useCallback(
    (b: LiveBetRecord) => {
      if (!slot || b.status !== "placed" || b.n === undefined) return 0;
      if (slot.lockAt - t <= LIVE_BETS.cancelCutoffMs) return 0;
      return Math.max(0, b.at + LIVE_BETS.cancelMs - t);
    },
    [slot, t],
  );
  const cancelOpen = myBets.some((b) => cancelLeft(b) > 0);
  // while a cancel button is up, tick fast enough for its countdown and its exact end
  useEffect(() => {
    if (!cancelOpen) return;
    const id = window.setInterval(() => setNow(serverNow()), 200);
    return () => window.clearInterval(id);
  }, [cancelOpen, serverNow]);

  /* the stage: the lineup while betting; the show from the shared start once revealed */
  useEffect(() => {
    if (!pub) return;
    const { slot: si, reveal: rv } = pub;
    if (!rv) {
      if (shown.current !== null && shown.current !== si.slot) {
        stopSound.current?.();
        shown.current = null;
      }
      // anchored once per round: a later clock estimate (a CDN copy's Age is whole seconds) must not move the bell
      const at = performance.now() + (si.lockAt - serverNow());
      if (lockPerf.current?.slot !== si.slot || Math.abs(lockPerf.current.at - at) > 3_000) lockPerf.current = { slot: si.slot, at };
      arenaShow.set({ game: si.game, lineup: pub.lineup, pick: shownPick, picks: shownPicks, round: null, closesAt: lockPerf.current.at });
      return;
    }
    if (shown.current === si.slot) {
      arenaShow.set({ pick: shownPick, picks: shownPicks });
      return;
    }
    shown.current = si.slot;
    // Chog Fight's show starts on the bell its walk-outs counted down to (if that's within 3 s of
    // today's estimate); the other shows start off the freshest clock estimate, as always
    const est = performance.now() - (serverNow() - si.lockAt);
    const anchor = si.game === "chog-fight" && lockPerf.current?.slot === si.slot && Math.abs(lockPerf.current.at - est) <= 3_000 ? lockPerf.current.at : est;
    const intoShow = performance.now() - anchor;
    const won = shownPicks.length ? shownPicks.includes(rv.winner) : null;
    arenaShow.set({
      game: si.game,
      lineup: pub.lineup,
      pick: shownPick,
      picks: shownPicks,
      // performance.now() of the shared start: a late arrival joins the show where everyone is
      round: { script: rv.script, winner: rv.winner, startedAt: performance.now() - intoShow, speed: 1, won: !!won },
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
        win: settle(pub.lineup, v.pick, v.stake, rv.winner).win,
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
    if (!pub || placing || pick < 0) return;
    const t = serverNow();
    if (t >= pub.slot.lockAt - LIVE.clientGraceMs) {
      setMessage("bets are closed for this round.");
      return;
    }
    const why = limitFor(pick, stake);
    if (why) {
      setMessage(why);
      return;
    }
    unlock();
    sfx.bet();
    setPlacing(true);
    setMessage(null);
    const req = newReq();
    const body = { game: pub.slot.game, slot: pub.slot.slot, pick, stake, serverSeedHash: pub.serverSeedHash, req };
    // optimistic: your bet shows now; the server's answer confirms or undoes it
    const optimistic: LiveBetRecord = { slot: pub.slot.slot, game: pub.slot.game, hash: pub.serverSeedHash, pick, stake, at: t, status: "placing", req };
    setMine((m) => (m ? { ...m, bets: [optimistic, ...m.bets] } : m));
    if (demoOn()) {
      const d = (demoStore.current ??= { balance: 10_000, bets: [] });
      if (d.balance < stake) setMessage("not enough pretend points for that stake");
      else {
        d.balance -= stake;
        const n = d.bets.filter((b) => b.game === optimistic.game && b.slot === optimistic.slot).length;
        d.bets.unshift({ ...optimistic, n, status: "placed" });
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
      setMine((m) => (m ? { ...m, balance: got.balance ?? m.balance, bets: [got.bet, ...m.bets.filter((b) => !sameStake(b, got.bet))] } : m));
      void loadPublic(`mybet-${Date.now()}`);
      return;
    }
    if (res && !res.ok) {
      if (res.status === 401) setSignedIn(false);
      setMessage(res.err.error);
      if (res.err.code === "stale") void loadPublic(`stale-${Date.now()}`);
    }
    // reconcile with what the server actually holds
    await loadMine();
  }, [pub, placing, pick, stake, limitFor, serverNow, loadMine, loadPublic]);

  /** take back one stake (inside its 5 s): the points come straight back */
  const cancel = useCallback(
    async (b: LiveBetRecord) => {
      if (!pub || b.n === undefined || cancelling !== null || cancelLeft(b) <= 0) return;
      const n = b.n;
      setCancelling(n);
      setMessage(null);
      buzzSoft();
      if (demoOn()) {
        const d = demoStore.current;
        const x = d?.bets.find((y) => y.game === b.game && y.slot === b.slot && y.n === n && y.status === "placed");
        if (d && x) {
          x.status = "cancelled";
          d.balance += x.stake;
          setMessage(`cancelled. ${x.stake.toLocaleString()} back.`);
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
        setMine((m) => (m ? { ...m, balance: got.balance ?? m.balance, bets: m.bets.map((y) => (y.game === got.bet.game && y.slot === got.bet.slot && y.n === got.bet.n ? got.bet : y)) } : m));
        setMessage(`cancelled. ${got.bet.stake.toLocaleString()} back.`);
        void loadPublic(`mybet-${Date.now()}`);
        return;
      }
      if (res && !res.ok) {
        if (res.status === 401) setSignedIn(false);
        setMessage(res.err.error);
      }
      await loadMine();
    },
    [pub, cancelling, cancelLeft, loadMine, loadPublic],
  );

  /* demo: settle your pretend bet when the show ends */
  useEffect(() => {
    if (!demoOn() || !demoStore.current || !pub?.reveal || phase !== "result") return;
    const d = demoStore.current;
    const { slot: si, lineup, reveal: rv } = pub;
    const ours = (b: LiveBetRecord) => b.slot === si.slot && b.game === si.game && b.status === "placed";
    if (!d.bets.some(ours)) return;
    let gain = 0;
    const bets = d.bets.map((b): LiveBetRecord => {
      if (!ours(b)) return b;
      const w = settle(lineup, b.pick, b.stake, rv.winner).win;
      gain += w;
      return { ...b, status: "settled", win: w };
    });
    demoStore.current = { balance: d.balance + gain, bets };
    void Promise.resolve().then(loadMine);
  }, [pub, phase, loadMine]);

  /* who's in the room: everyone's bets as they arrive, one row per bettor and pick */
  const bettors = useMemo(() => {
    if (!pub) return { list: [] as { name: string; pick: number; stake: number; at: number }[], count: 0 };
    const since = (now || pub.now) - pub.slot.openAt;
    const rows = pub.bettors.map((b) => ({ name: b.name, pick: b.pick, stake: b.stake, at: b.at }));
    // demo: your pretend bets never reach the server, so count them here
    if (demoOn())
      for (const p of myPicks) {
        const first = myBets.filter((b) => b.pick === p.pick && COUNTS.has(b.status)).reduce((a, b) => Math.min(a, b.at), Infinity);
        rows.push({ name: "you", pick: p.pick, stake: p.stake, at: first - pub.slot.openAt });
      }
    const regulars = pub.bots.filter((b) => b.at <= since).map((b) => ({ name: b.name, pick: b.pick, stake: b.stake, at: b.at }));
    const list = [...rows, ...regulars].sort((a, b) => b.at - a.at);
    return { list, count: new Set(list.map((b) => b.name)).size };
  }, [pub, now, myPicks, myBets]);

  return {
    pub,
    slot,
    phase,
    now: t,
    reveal,
    mine,
    myBets,
    myPicks,
    backing,
    limitFor,
    cancelLeft,
    cancel,
    cancelling,
    signedIn,
    /** the card you're choosing (-1: none) */
    pick,
    setPick,
    stake,
    setStake,
    bet,
    placing,
    message,
    verification,
    bettors,
    muted,
    toggleMute,
  };
}

export type LiveArenaApi = ReturnType<typeof useLiveArena>;
