"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_BET } from "../config";
import { settle } from "../engine";
import { scriptFor, verifyRound } from "../fair";
import { LIVE, liveScriptVersion, phaseAt, type LiveGame, type LivePhase } from "../live/schedule";
import type { LiveBetRecord, LiveBetResponse, LiveError, LiveMine, LivePublic } from "../live/types";
import { arenaShow } from "./showStore";
import { conduct } from "./conductor";
import { demoOn } from "./demo";
import { loadMuted, setMuted as persistMuted, sfx, unlock } from "./sound";

/**
 * One live game's client: its shared round, the same for everyone. The server's clock decides everything
 * (the slot, the lock, the reveal); this hook keeps a clock offset, fetches the public round on a
 * schedule (a few seconds apart while betting, once at the lock for the reveal, once after the
 * show for results, once when the next round opens), and starts the show at the shared moment, so
 * a viewer who arrives mid-fight joins it where everyone else is.
 *
 * Bets are optimistic: the card locks at once, the server's answer reconciles it (a refusal
 * unlocks it with the reason; a pending debit shows as pending until settlement decides).
 */

export type Verification = "none" | "checking" | "ok" | "fail";
type Res<T> = { ok: true; data: T; age: number } | { ok: false; status: number; err: LiveError };

/** the bettors list refreshes this often while betting (the bots arrive on the client's own clock) */
const POLL_BETTING_MS = 30_000;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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
  const [verification, setVerification] = useState<Verification>("none");
  const [muted, setMutedState] = useState(false);
  const [now, setNow] = useState(0);
  const offset = useRef(0);
  const lastSlot = useRef<number | null>(null);
  const shown = useRef<number | null>(null);
  const stopSound = useRef<(() => void) | null>(null);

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
  const myBet = useMemo(() => (slot && mine ? (mine.bets.find((b) => b.game === slot.game && b.slot === slot.slot && b.status !== "void") ?? null) : null), [mine, slot]);
  const shownPick = myBet ? myBet.pick : pick;

  /* the stage: the lineup while betting; the show from the shared start once revealed */
  useEffect(() => {
    if (!pub) return;
    const { slot: si, reveal: rv } = pub;
    if (!rv) {
      if (shown.current !== null && shown.current !== si.slot) {
        stopSound.current?.();
        shown.current = null;
      }
      arenaShow.set({ game: si.game, lineup: pub.lineup, pick: shownPick, round: null });
      return;
    }
    if (shown.current === si.slot) {
      arenaShow.set({ pick: shownPick });
      return;
    }
    shown.current = si.slot;
    const intoShow = serverNow() - si.lockAt;
    const won = myBet ? myBet.pick === rv.winner : null;
    arenaShow.set({
      game: si.game,
      lineup: pub.lineup,
      pick: shownPick,
      // performance.now() of the shared start: a late arrival joins the show where everyone is
      round: { script: rv.script, winner: rv.winner, startedAt: performance.now() - intoShow, speed: 1, won: !!won },
    });
    stopSound.current?.();
    stopSound.current = intoShow < rv.showMs ? conduct(si.game, rv.script, won) : null;
    setVerification("checking");
    const v = myBet ?? { pick: 0, stake: 100 };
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
        // and the show itself: the fight or race you watch re-derives from the same seed
        const sc = await scriptFor(si.game, pub.lineup, rv.winner, rv.serverSeed, rv.clientSeed, rv.nonce, liveScriptVersion(si.game, si.slot));
        setVerification(x.hashOk && x.outcomeOk && JSON.stringify(sc) === JSON.stringify(rv.script) ? "ok" : "fail");
      })
      .catch(() => setVerification("fail"));
  }, [pub, shownPick, myBet, serverNow]);

  /* ── betting ── */
  const bet = useCallback(async () => {
    if (!pub || placing || myBet || pick < 0) return;
    const t = serverNow();
    if (t >= pub.slot.lockAt - LIVE.clientGraceMs) {
      setMessage("bets are closed for this round.");
      return;
    }
    unlock();
    sfx.bet();
    setPlacing(true);
    setMessage(null);
    const body = { game: pub.slot.game, slot: pub.slot.slot, pick, stake, serverSeedHash: pub.serverSeedHash };
    // optimistic: the card shows your bet now; the server's answer confirms or undoes it
    const optimistic: LiveBetRecord = { slot: pub.slot.slot, game: pub.slot.game, hash: pub.serverSeedHash, pick, stake, at: t, status: "placing" };
    const other = (b: LiveBetRecord, o: LiveBetRecord) => b.slot !== o.slot || b.game !== o.game;
    setMine((m) => (m ? { ...m, bets: [optimistic, ...m.bets.filter((b) => other(b, optimistic))] } : m));
    if (demoOn()) {
      demoStore.current ??= { balance: 10_000, bets: [] };
      if (demoStore.current.balance < stake) {
        setMessage("not enough pretend points for that stake");
        await loadMine();
      } else {
        demoStore.current.balance -= stake;
        demoStore.current.bets.unshift({ ...optimistic, status: "placed" });
        await loadMine();
      }
      setPlacing(false);
      return;
    }
    let res: Res<LiveBetResponse> | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      res = await get<LiveBetResponse>("/api/games/arena/live/bet", { method: "POST", body: JSON.stringify(body) });
      // no answer: resend the IDENTICAL bet (the server finishes the same one; never charged twice)
      if (res.ok || (res.status !== 0 && res.status < 500)) break;
      if (res.err.code === "pending") break;
      await sleep(700 * (attempt + 1));
    }
    setPlacing(false);
    if (res && res.ok) {
      setMine((m) => (m ? { ...m, balance: res.data.balance ?? m.balance, bets: [res.data.bet, ...m.bets.filter((b) => other(b, res.data.bet))] } : m));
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
  }, [pub, placing, myBet, pick, stake, serverNow, loadMine, loadPublic]);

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

  /* who's betting: real wallets and bots, as they arrive */
  const bettors = useMemo(() => {
    if (!pub) return { list: [], real: 0, bots: 0 };
    const since = (now || pub.now) - pub.slot.openAt;
    const real = pub.bettors.map((b) => ({ ...b, bot: false }));
    // demo: your pretend bet never reaches the server, so count it here
    if (demoOn() && myBet && myBet.slot === pub.slot.slot && myBet.game === pub.slot.game)
      real.push({ name: "you", pick: myBet.pick, stake: myBet.stake, at: myBet.at - pub.slot.openAt, bot: false });
    const bots = pub.bots.filter((b) => b.at <= since).map((b) => ({ name: b.name, pick: b.pick, stake: b.stake, at: b.at, bot: true }));
    const list = [...real, ...bots].sort((a, b) => b.at - a.at);
    return { list, real: real.length, bots: bots.length };
  }, [pub, now, myBet]);

  return {
    pub,
    slot,
    phase,
    now: t,
    reveal,
    mine,
    myBet,
    signedIn,
    pick: shownPick,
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
