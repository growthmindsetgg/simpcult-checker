"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_BET, type ArenaGameId } from "../config";
import type { Lineup } from "../engine";
import { CLIENT_SEED_RE, randomHex, verifyRound } from "../fair";
import type { ArenaError, ArenaPlayResponse, ArenaRound, ArenaState } from "../types";
import { arenaShow } from "./showStore";
import { showDuration, showSpeed, skipTo } from "./timeline";
import { demoApi, demoOn } from "./demo";
import { conduct } from "./conductor";
import { loadMuted, setMuted as persistMuted, sfx, unlock } from "./sound";
import { usePayWith } from "../../shared/PayWith";
import { amountIn, answered, purseOf, type Purse } from "../../shared/purse";

/**
 * The arena's money path, with no opinion on how the show is drawn: state, the play request and
 * its retries, seeds, in-browser verification, the balance. Same retry rule as roulette: a request
 * that fails without an answer is resent IDENTICAL (the server finishes the same round); only a
 * rotated commitment ("stale-commit") starts over with a fresh seed.
 */

export type Status = "loading" | "signedOut" | "ready" | "error";
export type Phase = "betting" | "showing" | "result";
export type Verification = "none" | "checking" | "ok" | "fail";

type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; err: ArenaError };

const RETRY_DELAY_MS = 700;
const SEED_KEY = "simp-arena-seed";
export const fmt = (n: number) => n.toLocaleString("en-US");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** wait until the show clock passes `end` (a skip moves the clock, so this ends early with it) */
async function untilShowEnds(end: number) {
  for (;;) {
    const r = arenaShow.get().round;
    const at = arenaShow.elapsed();
    if (!r || at < 0 || at >= end) return;
    await sleep(Math.min(250, Math.max(16, (end - at) / r.speed)));
  }
}

async function api<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    // a hung request ends as "offline" instead of leaving the round locked
    const r = await fetch(url, { signal: AbortSignal.timeout(20_000), ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    // an answer cut off half way is a lost answer (the catch below), never an empty "ok"
    const data = r.ok ? await r.json() : await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, data: data as T };
    return { ok: false, status: r.status, err: { code: "server", error: "something went wrong", ...(data as object) } as ArenaError };
  } catch {
    return { ok: false, status: 0, err: { code: "server", error: "you look offline. check your connection." } };
  }
}

function loadSeed(): string {
  try {
    const s = window.localStorage.getItem(SEED_KEY);
    if (s && CLIENT_SEED_RE.test(s)) return s;
  } catch {}
  return randomHex(8);
}

export function useArenaGame(game: ArenaGameId, reducedMotion: boolean) {
  const [status, setStatus] = useState<Status>("loading");
  const [phase, setPhase] = useState<Phase>("betting");
  /** both balances as the server last said (null until it has) */
  const [purse, setPurse] = useState<Purse | null>(null);
  /** Points or sPoints for the next stake (games/shared/PayWith.tsx) */
  const pay = usePayWith(purse, demoOn());
  const balance = purse ? amountIn(purse, pay.sp) : null;
  const [lineup, setLineup] = useState<Lineup | null>(null);
  const [commit, setCommit] = useState<{ hash: string; nonce: number | null } | null>(null);
  const [pick, setPickState] = useState(-1);
  const [stake, setStake] = useState<number>(DEFAULT_BET);
  const [seed, setSeedState] = useState<string>("");
  const [last, setLast] = useState<ArenaPlayResponse | null>(null);
  const [recent, setRecent] = useState<ArenaRound[]>([]);
  const [verification, setVerification] = useState<Verification>("none");
  const [message, setMessage] = useState<string | null>(null);
  const busy = useRef(false);
  const reloadOnAgain = useRef(false);
  // sound: muted state (remembered per device) and the running round's conductor
  const [muted, setMutedState] = useState(false);
  const stopSound = useRef<(() => void) | null>(null);
  useEffect(() => {
    void Promise.resolve().then(() => setMutedState(loadMuted())); // after mount: localStorage is client-only
    return () => stopSound.current?.();
  }, []);
  const toggleMute = useCallback(() => {
    setMutedState((m) => {
      persistMuted(!m);
      if (m) unlock();
      return !m;
    });
  }, []);
  // after a result: the next round's lineup waits until the player is ready to bet again
  const [nextLineup, setNextLineup] = useState<Lineup | null>(null);

  const url = `/api/games/arena/${game}`;
  // dev-only `?demo=1`: a local stand-in for the API (see demo.ts)
  const demo = useRef<ReturnType<typeof demoApi> | null>(null);
  const call = useCallback(
    async <T,>(path: "state" | "play", init?: RequestInit): Promise<ApiResult<T>> => {
      if (demoOn()) {
        demo.current ??= demoApi(game);
        return { ok: true, data: (await demo.current(path, init?.body ? JSON.parse(String(init.body)) : undefined)) as T };
      }
      return api<T>(`${url}/${path}`, init);
    },
    [game, url],
  );

  const showLineup = useCallback(
    (l: Lineup | null) => {
      setLineup(l);
      arenaShow.set({ game, lineup: l, round: null });
    },
    [game],
  );

  const load = useCallback(async () => {
    const r = await call<ArenaState>("state");
    if (!r.ok) {
      if (r.status === 401) setStatus("signedOut");
      else {
        setStatus("error");
        setMessage(r.err.error);
      }
      return;
    }
    setSeedState((cur) => cur || loadSeed());
    setPurse(purseOf(r.data));
    setRecent(r.data.recent);
    setCommit(r.data.serverSeedHash ? { hash: r.data.serverSeedHash, nonce: r.data.nonce } : null);
    showLineup(r.data.lineup);
    setStatus("ready");
  }, [call, showLineup]);

  useEffect(() => {
    arenaShow.set({ game, lineup: null, pick: -1, round: null });
    void Promise.resolve().then(load); // fetch after mount (setState only lands after the await)
  }, [game, load]);

  const setPick = useCallback((i: number) => {
    setPickState(i);
    arenaShow.set({ pick: i });
  }, []);

  const setSeed = useCallback((s: string) => {
    setSeedState(s);
    try {
      if (CLIENT_SEED_RE.test(s)) window.localStorage.setItem(SEED_KEY, s);
    } catch {}
  }, []);

  const play = useCallback(async () => {
    if (busy.current || !commit || !lineup || pick < 0 || phase === "showing") return;
    if (!CLIENT_SEED_RE.test(seed)) {
      setMessage("your seed must be 8–64 letters, digits, - or _");
      return;
    }
    busy.current = true;
    // the bet tap is the user gesture browsers need before any sound
    unlock();
    sfx.bet();
    setMessage(null);
    setVerification("none");
    const sp = pay.sp;
    let hash = commit.hash;
    let clientSeed = seed;
    let res: ApiResult<ArenaPlayResponse> | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      res = await call<ArenaPlayResponse>("play", {
        method: "POST",
        body: JSON.stringify({ pick, stake, clientSeed, serverSeedHash: hash, ...(sp ? { sp: true } : {}) }),
      });
      if (res.ok) break;
      const { err, status: code } = res;
      if (err.code === "stale-commit" && err.serverSeedHash) {
        // the lineup changed under us: show the new one and let the player pick again
        setCommit({ hash: err.serverSeedHash, nonce: err.nonce ?? null });
        if (err.lineup) showLineup(err.lineup);
        hash = err.serverSeedHash;
        clientSeed = randomHex(8);
        setSeed(clientSeed);
        res = null;
        setMessage("the lineup changed. check the odds and go again.");
        break;
      }
      if (code === 0 || code >= 500 || err.code === "busy") {
        await sleep(RETRY_DELAY_MS * (attempt + 1));
        continue;
      }
      break;
    }
    if (!res) {
      busy.current = false;
      return;
    }
    if (!res.ok) {
      busy.current = false;
      if (res.status === 401) setStatus("signedOut");
      setMessage(res.err.error);
      if (res.err.serverSeedHash) setCommit({ hash: res.err.serverSeedHash, nonce: res.err.nonce ?? null });
      if (res.err.lineup) showLineup(res.err.lineup);
      return;
    }
    const d = res.data;
    // the show: the played lineup stays on stage until it ends
    const speed = showSpeed(reducedMotion);
    arenaShow.set({ lineup: d.lineup, pick: d.pick, round: { script: d.script, winner: d.winner, startedAt: performance.now(), speed, won: d.win > 0 } });
    stopSound.current?.();
    stopSound.current = conduct(game, d.script, d.win > 0);
    setPhase("showing");
    setLast(d);
    setVerification("checking");
    void verifyRound(
      // `at`: the server priced the round at its own play time; a browser clock on the other side of a cutover must not fail it
      { game, serverSeed: d.serverSeed, serverSeedHash: d.serverSeedHash, clientSeed: d.clientSeed, nonce: d.nonce, pick: d.pick, stake: d.stake, winner: d.winner, win: d.win, at: d.at },
      d.lineup,
    ).then(
      (v) => setVerification(v.hashOk && v.outcomeOk ? "ok" : "fail"),
      () => setVerification("fail"),
    );
    await untilShowEnds(showDuration(d.script));
    setPhase("result");
    setPurse((p) => (p ? answered(p, d) : p));
    setRecent((r) => [d, ...r.filter((x) => x.roundId !== d.roundId)].slice(0, 20));
    if (d.nextServerSeedHash) setCommit({ hash: d.nextServerSeedHash, nonce: d.nextNonce });
    else setCommit(null);
    setSeed(randomHex(8));
    busy.current = false;
    if (d.creditPending) setMessage("your win is logged and will land shortly.");
    // no next round in the answer: fetch it when the player is ready to bet again, not now. A reload
    // here swapped the lineup under the result card (the win badge landed on the wrong entrant) and
    // cleared the stage mid-outro
    if (!d.nextServerSeedHash) reloadOnAgain.current = true;
    else setNextLineup(d.nextLineup);
  }, [commit, lineup, pick, phase, seed, call, stake, pay.sp, game, reducedMotion, setSeed, showLineup]);

  /** jump to the end of the show: the deciding moment and the outro still play */
  const skip = useCallback(() => {
    const r = arenaShow.get().round;
    if (!r || phase !== "showing") return;
    const target = skipTo(r.script);
    const at = arenaShow.elapsed();
    if (at >= target) return;
    arenaShow.set({ round: { ...r, skipped: (r.skipped ?? 0) + (target - at) } });
  }, [phase]);

  /** the next round: same stake; the same contestant stays picked if it's in the new lineup */
  const again = useCallback(() => {
    const next = nextLineup ?? lineup;
    const prevId = last ? last.lineup.entrants[last.pick]?.id : undefined;
    const keep = next && prevId ? next.entrants.findIndex((e) => e.id === prevId) : -1;
    setPhase("betting");
    stopSound.current?.();
    if (reloadOnAgain.current) {
      reloadOnAgain.current = false;
      arenaShow.set({ round: null });
      void load();
    } else if (nextLineup) showLineup(nextLineup);
    // never leave a finished show on stage while betting
    else arenaShow.set({ round: null });
    setPick(keep);
    setNextLineup(null);
  }, [nextLineup, lineup, last, showLineup, setPick, load]);

  return { status, phase, balance, purse, pay, lineup, commit, pick, setPick, stake, setStake, seed, setSeed, play, again, skip, last, recent, verification, message, muted, toggleMute };
}

export type ArenaGameApi = ReturnType<typeof useArenaGame>;
