"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { CHIPS, DEFAULT_CHIP, MAX_TOTAL, MIN_TOTAL, colorOf } from "../config";
import { SPOTS, type Bet } from "../bets";
import { CLIENT_SEED_RE, randomHex, verifySpin } from "../fair";
import type { RecentRoulette, RouletteError, RouletteSpinResponse, RouletteState } from "../types";
import { wheel, type WheelDriver } from "./wheelBridge";
import { leave as leaveSound, loadMuted, setMuted as persistMuted, sfx, unlock } from "./sound";
import { celebrate, endCelebration, isBigWin } from "../../shared/bigWinRule";
import { toast } from "@/components/Toast";
import { GUEST_TRIAL, guestCanPlay, guestPhase, guestStoreOf } from "../../shared/guest";
import { endGuestTryAfter, useGuestLock, useGuestSession, useSignedInAs } from "../../shared/useGuest";
import { usePayWith } from "../../shared/PayWith";
import { NO_PURSE, amountIn, answered, purseOf, spent as afterStake, type Purse } from "../../shared/purse";
import { guestRoulette } from "./guestRoulette";

/**
 * All of roulette's game logic, with no opinion about how the wheel is drawn. The money path
 * (state, the spin request and its retries, seeds, browser-side verification, the balance) is
 * the slot's; the wheel is driven through a `WheelDriver`: the 3D stage's, or the flat SVG one.
 */

export type Status = "loading" | "signedOut" | "ready" | "error";
export type Phase = "betting" | "spinning" | "result";
export type Verification = "none" | "checking" | "ok" | "fail";
export type Layout = Record<string, number>;

export type Result = {
  spinId: string;
  pocket: number;
  totalWin: number;
  total: number;
  /** spot → points it returned (winning spots only) */
  won: Record<string, number>;
};

const RETRY_DELAY_MS = 700;
const NOTICE_MS = 2500; // how long a passing word ("Not enough points…") keeps the croupier's line
const LAND_TIMEOUT_MS = 16000; // a driver that never resolves (stage torn down mid-spin) can't hold a spin hostage
const BREAK_NUDGE_EVERY = 8;
const CHIP_KEY = "simp-roulette-chip";
/**
 * After a spin the chips stay on the felt this long (the winning ones are marked), then the croupier
 * sweeps them all: every round starts on an empty table. "Rebet" puts the last bets back.
 */
export const SWEEP_MS = { lose: 2_800, win: 3_800 } as const;

type ApiResult<T> = { ok: true; data: T } | { ok: false; status: number; err: RouletteError };

const LINES = {
  idle: "Place your bets.",
  empty: "Place your chips, then spin. The lines between numbers take splits and corners.",
  emptyTouch: "Tap the felt to bet. Hold a number for splits and corners.",
  removing: "Tap a chip to take it back.",
  lastTry: "That was your last free try. Sign in to keep playing.",
  spinning: "No more bets.",
  loss: ["The house takes it.", "Not this time. The wheel turns again.", "No winning chips this spin."],
  breather: ["Taking a break is always a good move.", "The wheel will still be here tomorrow."],
} as const;

export const fmt = (n: number) => n.toLocaleString("en-US");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const newSeed = () => randomHex(8);
const settleWithin = (p: Promise<unknown> | undefined, ms: number) =>
  Promise.race([Promise.resolve(p).then(() => undefined, () => undefined), sleep(ms)]);

export const layoutTotal = (l: Layout) => Object.values(l).reduce((a, b) => a + b, 0);
const toBets = (l: Layout): Bet[] => Object.entries(l).map(([spot, amount]) => ({ spot, amount }));

async function api<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  try {
    // a hung request ends as "offline" after 20s instead of leaving the round spinning forever
    const r = await fetch(url, {
      signal: AbortSignal.timeout(20_000),
      ...init,
      headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    });
    // an answer cut off half way is a lost answer (the catch below), never an empty "ok"
    const data = r.ok ? await r.json() : await r.json().catch(() => ({}));
    if (r.ok) return { ok: true, data: data as T };
    return { ok: false, status: r.status, err: { code: "server", error: "Something went wrong. Try again in a moment.", ...(data as object) } as RouletteError };
  } catch {
    return { ok: false, status: 0, err: { code: "server", error: "You seem to be offline. Check your connection and try again." } };
  }
}

/**
 * One spin. The server treats (commitment, your seed, layout) as one spin however often it
 * arrives, so a request that fails without an answer (offline, 5xx, "busy": a double click
 * racing itself) is sent again, IDENTICAL: if the first did land, the retry returns that spin.
 * Only a rotated commitment ("stale-commit") starts over, with a brand-new seed.
 */
async function postSpin(
  bets: Bet[],
  seed: string,
  hash: string,
  nonce: number | null,
  sp: boolean,
): Promise<{ r: ApiResult<RouletteSpinResponse>; commit: { hash: string; nonce: number | null }; seed: string }> {
  const send = (clientSeed: string, serverSeedHash: string) =>
    api<RouletteSpinResponse>("/api/games/roulette/spin", { method: "POST", body: JSON.stringify({ bets, clientSeed, serverSeedHash, ...(sp ? { sp: true } : {}) }) });
  let commit = { hash: hash.toLowerCase(), nonce };
  let sent = seed;
  let r = await send(seed, hash);
  if (!r.ok && (r.status === 0 || r.status >= 500 || r.err.code === "busy")) {
    await sleep(RETRY_DELAY_MS);
    r = await send(seed, hash);
  }
  if (!r.ok && r.err.code === "stale-commit" && r.err.serverSeedHash) {
    // the server rotated the commitment: the spin goes on the one it just showed us
    commit = { hash: r.err.serverSeedHash.toLowerCase(), nonce: r.err.nonce ?? null };
    sent = newSeed();
    r = await send(sent, r.err.serverSeedHash);
  }
  return { r, commit, seed: sent };
}

const NOOP: WheelDriver = { push() {}, land: async () => {}, rest() {}, highlight() {}, focus() {} };

export function useWheelReady(): { driver: WheelDriver | null; ready: boolean } {
  const driver = useSyncExternalStore(wheel.subscribe, () => wheel.driver, () => null);
  const ready = useSyncExternalStore(wheel.subscribe, () => wheel.ready, () => false);
  return { driver, ready };
}

export type RouletteGameApi = ReturnType<typeof useRouletteGame>;

/**
 * @param flatDriver  the SVG wheel's driver (used when no 3D wheel is ready)
 */
export function useRouletteGame({ flatDriver }: { flatDriver: RefObject<WheelDriver | null> }) {
  const busy = useRef(false);
  const alive = useRef(true);
  const winId = `rl-win-${useId().replace(/[^\w-]/g, "")}`;
  const countCancel = useRef<(() => void) | null>(null);
  const lossStreak = useRef(0);
  // the "back to the board" camera move after a result; cleared when the next spin starts
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lineTurn = useRef(0);

  const [status, setStatus] = useState<Status>("loading");
  const statusRef = useRef<Status>("loading");
  /** state asked again and again without a commitment: a little later each time */
  const [tries, setTries] = useState(0);
  const [purse, setPurse] = useState<Purse>(NO_PURSE); // what the readout shows (lags during the win count-up)
  const [serverPurse, setServerPurse] = useState<Purse>(NO_PURSE); // the balances the server last confirmed
  const [hash, setHash] = useState<string | null>(null);
  const [nonce, setNonce] = useState<number | null>(null);
  const [recent, setRecent] = useState<RecentRoulette[]>([]);
  const [chip, setChipState] = useState<number>(DEFAULT_CHIP);
  const [layout, setLayout] = useState<Layout>({});
  const [history, setHistory] = useState<Layout[]>([]);
  const [lastLayout, setLastLayout] = useState<Layout | null>(null);
  const [phase, setPhase] = useState<Phase>("betting");
  const [result, setResult] = useState<Result | null>(null);
  const [clientSeed, setClientSeed] = useState("");
  const [muted, setMutedState] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [touch, setTouch] = useState(false);
  const [say, setSay] = useState<string>(LINES.idle);
  const [banner, setBanner] = useState<{ amount: number; key: number } | null>(null);
  const [lastSpin, setLastSpin] = useState<RouletteSpinResponse | null>(null);
  const [verification, setVerification] = useState<Verification>("none");
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);
  /** "take back" mode: a tap on a spot lifts its chips instead of adding one (touch has no right click) */
  const [removing, setRemoving] = useState(false);
  /** the last round's chips are still on the felt, waiting for the sweep: they are not a bet */
  const [spent, setSpent] = useState(false);
  const sweepTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Guest mode (games/shared/guest.ts): the server says signed out and a guest try is started, so
   * the table runs here (./guestRoulette) for pretend points; nothing is sent. Each try is one
   * spin, over once its result has been on screen (`guestShowing` until then).
   */
  const guest = useGuestSession("roulette");
  const guestApi = useMemo(() => guestRoulette(guestStoreOf("roulette")), []);
  const guestRef = useRef(false);
  const [guestMode, setGuestMode] = useState(false);
  const [guestShowing, setGuestShowing] = useState(false);
  const guestUnlock = useRef<(() => void) | null>(null);
  useGuestLock("roulette", guest, guestShowing);
  useEffect(() => () => guestUnlock.current?.(), []);
  /** Points or sPoints: which balance the next spin comes from (games/shared/PayWith.tsx) */
  const pay = usePayWith(status === "ready" ? serverPurse : null, guestMode);
  const balance = amountIn(purse, pay.sp);
  const serverBalance = amountIn(serverPurse, pay.sp);
  const money = pay.sp ? "sPoints" : "points";
  /** a guest between tries (the last result is still up) or out of them: the felt takes no chips */
  const guestDone = guestMode && guestPhase(guest) !== "ready";

  const pick = (set: readonly string[]) => set[lineTurn.current++ % set.length];
  const { driver: stageDriver, ready: stageReady } = useWheelReady();
  const driverNow = useCallback((): WheelDriver => (wheel.ready && wheel.driver ? wheel.driver : (flatDriver.current ?? NOOP)), [flatDriver]);

  // ── boot ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    alive.current = true;
    /* eslint-disable react-hooks/set-state-in-effect -- one-time hydration of browser-only prefs */
    setMutedState(loadMuted());
    setClientSeed(newSeed());
    setTouch(window.matchMedia("(pointer: coarse)").matches);
    try {
      const c = Number(localStorage.getItem(CHIP_KEY));
      if ((CHIPS as readonly number[]).includes(c)) setChipState(c);
    } catch {}
    /* eslint-enable react-hooks/set-state-in-effect */
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMq = () => setReduceMotion(mq.matches);
    onMq();
    mq.addEventListener("change", onMq);
    return () => {
      alive.current = false;
      mq.removeEventListener("change", onMq);
      countCancel.current?.();
      leaveSound();
    };
  }, []);

  const loadState = useCallback(async () => {
    const asGuest = guestRef.current;
    const r = asGuest ? await guestApi.state() : await api<RouletteState>("/api/games/roulette/state");
    // an answer for the table this no longer is (a guest sat down, or signed in, while it was on its way):
    // the switch asked for its own
    if (!alive.current || asGuest !== guestRef.current) return null;
    if (r.ok) {
      setPurse(purseOf(r.data));
      setServerPurse(purseOf(r.data));
      setHash(r.data.serverSeedHash);
      setNonce(r.data.nonce);
      setRecent(r.data.recent);
      setStatus("ready");
      setTries(0);
      return r.data;
    }
    if (r.status === 401) setStatus("signedOut");
    else if (statusRef.current === "ready") {
      // a table already open stays open: no commitment until the server answers, so this keeps asking
      setHash(null);
      setNotice("Lost the connection. Checking the table again…");
    } else setStatus("error");
    return null;
  }, [guestApi]);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    void loadState(); // fetch on mount
  }, [loadState]);

  // signed out, and a guest try that can still spin here: switch to the local table (no request)
  useEffect(() => {
    if (status !== "signedOut" || guestRef.current || !guestCanPlay(guest, "roulette")) return;
    guestRef.current = true;
    setGuestMode(true);
    void loadState();
  }, [status, guest, loadState]);

  // signed in from this page (the menu's sign-in) after /state said signed out: back to the real
  // table, guest try or not (real points from here; the guest try stays used or unused as it was)
  const signedInAs = useSignedInAs();
  useEffect(() => {
    if (!signedInAs || (status !== "signedOut" && !guestRef.current)) return;
    guestRef.current = false;
    setGuestMode(false);
    setGuestShowing(false);
    void loadState();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new sign-in moves it
  }, [signedInAs]);

  useEffect(() => {
    if (status !== "error") return;
    const t = setInterval(() => void loadState(), 20000);
    return () => clearInterval(t);
  }, [status, loadState]);

  useEffect(() => {
    if (status !== "ready" || hash !== null || phase === "spinning") return;
    const t = setTimeout(() => {
      const next = () => alive.current && setTries((n) => n + 1);
      if (document.hidden) next();
      else void loadState().then((d) => d?.serverSeedHash || next());
    }, Math.min(10_000, Math.round(1500 * 1.5 ** Math.min(tries, 6))));
    return () => clearTimeout(t);
  }, [status, hash, phase, tries, loadState]);

  // a wheel that comes up (3D ready, or back after a quality change) shows the last result's pocket
  const lastPocket = recent[0]?.pocket ?? null;
  const lastPocketRef = useRef(lastPocket);
  useEffect(() => {
    lastPocketRef.current = lastPocket;
  }, [lastPocket]);
  useEffect(() => {
    if (busy.current) return;
    const d = stageReady && stageDriver ? stageDriver : flatDriver.current;
    d?.rest(lastPocketRef.current);
  }, [stageReady, stageDriver, flatDriver, lastPocket]);

  // ── the layout ─────────────────────────────────────────────────────────────
  const total = useMemo(() => (spent ? 0 : layoutTotal(layout)), [layout, spent]);
  const locked = phase === "spinning";

  /** the last round's chips leave the felt (they were settled by that spin: none of them is a bet now) */
  const sweep = useCallback(() => {
    if (sweepTimer.current) clearTimeout(sweepTimer.current);
    sweepTimer.current = null;
    setSpent(false);
    setLayout({});
    setHistory([]);
  }, []);
  useEffect(
    () => () => {
      if (sweepTimer.current) clearTimeout(sweepTimer.current);
    },
    [],
  );

  /** leaving the result view: the marks go */
  const clearResult = useCallback(() => {
    if (phase !== "result") return;
    setPhase("betting");
    setResult(null);
    driverNow().highlight(null, false);
  }, [phase, driverNow]);

  /** the bets on the felt now (the last round's chips, still waiting for the sweep, are not) */
  const felt: Layout = spent ? {} : layout;
  const commit = (next: Layout) => {
    if (spent) sweep();
    setHistory((h) => (spent ? [{}] : [...h.slice(-49), layout]));
    setLayout(next);
    setNotice(null);
    clearResult();
  };

  const place = (spot: string) => {
    if (locked || !SPOTS.has(spot)) return;
    if (guestDone) {
      setNotice(guestPhase(guest) === "locked" ? "You’ve used your free tries here. Sign in to keep playing." : "One moment: your last result is still up.");
      return;
    }
    unlock();
    const room = MAX_TOTAL - total;
    if (room <= 0) {
      setNotice(`The table maximum is ${fmt(MAX_TOTAL)} points a spin.`);
      sfx.error();
      return;
    }
    const add = Math.min(chip, room);
    if (add < chip && add < 10) {
      setNotice(`The table maximum is ${fmt(MAX_TOTAL)} points a spin.`);
      sfx.error();
      return;
    }
    if (status === "ready" && total + add > serverBalance) {
      setNotice(`Not enough ${money} for another chip.`);
      sfx.error();
      return;
    }
    sfx.chip();
    commit({ ...felt, [spot]: (felt[spot] ?? 0) + add });
    if (add < chip) setNotice(`Only ${fmt(add)} fit under the ${fmt(MAX_TOTAL)} table maximum.`);
  };

  /** take one chip's worth back off a spot (right click, Delete, or a tap in "take back" mode) */
  const remove = (spot: string) => {
    if (locked) return;
    if (spent) {
      // the last round's chips: gone at a touch, no waiting for the sweep
      sweep();
      sfx.remove();
      return;
    }
    if (!layout[spot]) return;
    const left = layout[spot] - chip;
    const next = { ...layout };
    if (left >= 10) next[spot] = left;
    else delete next[spot];
    sfx.remove();
    commit(next);
  };

  /** a tap or click on a spot: a chip down, or its chips back in "take back" mode */
  const tap = (spot: string) => (removing ? remove(spot) : place(spot));

  const undo = () => {
    if (locked || spent || history.length === 0) return;
    setLayout(history[history.length - 1]);
    setHistory((h) => h.slice(0, -1));
    setNotice(null);
    clearResult();
    sfx.remove();
  };

  const clear = () => {
    if (locked) return;
    setRemoving(false);
    if (spent) {
      sweep();
      sfx.remove();
      return;
    }
    if (total === 0) return;
    commit({});
    sfx.remove();
  };

  const rebet = () => {
    if (locked || !lastLayout || guestDone) return;
    const t = layoutTotal(lastLayout);
    if (status === "ready" && t > serverBalance) {
      setNotice(`Not enough ${money} to repeat the last spin.`);
      return;
    }
    setRemoving(false);
    sfx.chip();
    commit({ ...lastLayout });
  };

  const double = () => {
    if (locked || total === 0 || guestDone) return;
    if (total * 2 > MAX_TOTAL) return setNotice(`Doubled, that’s over the ${fmt(MAX_TOTAL)} table maximum.`);
    if (status === "ready" && total * 2 > serverBalance) return setNotice(`Not enough ${money} to double.`);
    sfx.chip();
    commit(Object.fromEntries(Object.entries(layout).map(([k, v]) => [k, v * 2])));
  };

  const setChip = (c: number) => {
    setChipState(c);
    try {
      localStorage.setItem(CHIP_KEY, String(c));
    } catch {}
  };

  const toggleMute = () => {
    const m = !muted;
    setMutedState(m);
    persistMuted(m);
    if (!m) unlock();
  };

  // ── win count-up: writes text directly, no React renders per frame ─────────
  const countUp = (to: number, ms: number, onDone: () => void) => {
    countCancel.current?.();
    const el = document.getElementById(winId);
    if (!el || ms <= 0) {
      if (el) el.textContent = fmt(to);
      onDone();
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      el.textContent = fmt(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
      else {
        countCancel.current = null;
        onDone();
      }
    };
    raf = requestAnimationFrame(step);
    countCancel.current = () => {
      cancelAnimationFrame(raf);
      el.textContent = fmt(to);
      countCancel.current = null;
      onDone();
    };
  };

  const seedValid = CLIENT_SEED_RE.test(clientSeed);
  const canAfford = total <= serverBalance;
  const canSpinWith = (t: number) => status === "ready" && !!hash && t >= MIN_TOTAL && t <= MAX_TOTAL && t <= serverBalance && seedValid && phase !== "spinning" && !guestDone;
  const canSpin = canSpinWith(total);
  /** "spin again": the last round's bets, put back and spun in one press */
  const lastTotal = lastLayout ? layoutTotal(lastLayout) : 0;
  const canSpinAgain = canSpinWith(lastTotal);

  // ── the spin ──────────────────────────────────────────────────────────────
  /** `again`: these bets (the last round's) instead of the ones on the felt */
  const runSpin = async (again?: Layout) => {
    const spunLayout = { ...(again ?? felt) };
    const stake = layoutTotal(spunLayout);
    if (busy.current || !canSpinWith(stake) || !hash) return;
    // a guest: storage as it is now
    if (guestRef.current && guestPhase(guestStoreOf("roulette").get()) !== "ready") return;
    busy.current = true;
    if (guestRef.current) setGuestShowing(true);
    /** a guest's spin has had its result on screen (after the hold): on to the next try, or the locked card */
    const guestAfter = (ms: number) => {
      if (!guestRef.current) return;
      guestUnlock.current?.();
      guestUnlock.current = endGuestTryAfter("roulette", ms + GUEST_TRIAL.resultHoldMs, (s) => {
        if (!alive.current) return;
        setGuestShowing(false);
        // the next try starts with the full pretend points
        if (s && guestPhase(s) === "ready") {
          setPurse(purseOf(s));
          setServerPurse(purseOf(s));
        }
      });
    };
    unlock();
    endCelebration();
    countCancel.current?.();
    const bets = toBets(spunLayout);
    if (sweepTimer.current) clearTimeout(sweepTimer.current);
    sweepTimer.current = null;
    setSpent(false);
    setLayout(spunLayout);
    setPhase("spinning");
    setRemoving(false);
    // an undo after the spin must never bring back chips from before it
    setHistory([]);
    setResult(null);
    setBanner(null);
    setNotice(null);
    setSay(LINES.spinning);
    const w = document.getElementById(winId);
    if (w) w.textContent = "0";
    const before = serverPurse;
    const sp = pay.sp;
    setPurse(afterStake(before, stake, sp));

    const d = driverNow();
    d.highlight(null, false);
    d.focus("spin");
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = null;
    d.push();
    sfx.push();

    const seedNow = clientSeed;
    const t0 = performance.now();
    setClientSeed(newSeed());
    // `commit` is what was locked in before the spin that settled: the reveal must match it
    const { r, commit, seed: sentSeed } = guestRef.current
      ? { r: await guestApi.spin(bets, seedNow, hash), commit: { hash: hash.toLowerCase(), nonce }, seed: seedNow }
      : await postSpin(bets, seedNow, hash, nonce, sp);
    const tResponse = performance.now();
    if (!alive.current) return;

    if (!r.ok) {
      d.focus("bet");
      sfx.stop();
      sfx.error();
      setPurse(before);
      setPhase("betting");
      busy.current = false;
      setGuestShowing(false);
      // no answer: the spin may have landed. Ask, and say so if it did (its chips come off the felt)
      const lost = r.status === 0 || r.status >= 500;
      if (r.status === 401) setStatus("signedOut");
      else
        void loadState().then((d) => {
          const found = lost && alive.current && d?.recent.find((x) => x.clientSeed === sentSeed);
          if (!found) return;
          sweep();
          setLastLayout(spunLayout);
          setNotice(`That spin did go through: ${found.pocket}, ${colorOf(found.pocket)}. It paid ${fmt(found.totalWin)} on ${fmt(found.total)}.`);
        });
      if (r.err.code === "insufficient") setSay(sp ? "Not enough sPoints for this spin. Remove some chips or switch to Points." : "Not enough points for this spin. Remove some chips or earn more in the portal.");
      else {
        setSay(LINES.idle);
        if (lost) toast.warn("No answer from the table", "Checking whether that spin landed.");
        else toast.bad("That spin didn’t go through", r.err.error);
      }
      return;
    }

    const res = r.data;
    setServerPurse((p) => answered(p, res));
    setHash(res.nextServerSeedHash);
    setNonce(res.nextNonce);
    setLastLayout(spunLayout);
    if (!res.nextServerSeedHash || res.balance === null || (sp && typeof res.sPoints !== "number")) void loadState();

    // a driver that throws or never settles (a stage torn down mid-spin) must not hold the table:
    // the result shows anyway, on time
    sfx.flight(d === flatDriver.current ? "flat" : "3d", reduceMotion);
    await settleWithin(
      (async () => d.land(res.pocket, { short: reduceMotion }))().catch((e) => console.error("[roulette] land failed", e)),
      LAND_TIMEOUT_MS,
    );
    if (!alive.current) return;

    // the ball has landed: now the number may show everywhere
    setLastSpin(res);
    setRecent((prev) =>
      [
        {
          spinId: res.spinId,
          at: Date.now(),
          pocket: res.pocket,
          total: res.total,
          totalWin: res.totalWin,
          bets: res.bets,
          nonce: res.nonce,
          clientSeed: res.clientSeed,
          serverSeed: res.serverSeed,
          serverSeedHash: res.serverSeedHash,
        },
        ...prev.filter((p) => p.spinId !== res.spinId),
      ].slice(0, 20),
    );
    const tLanded = performance.now();
    setVerification("checking");
    const sameCommit = res.serverSeedHash.toLowerCase() === commit.hash && (commit.nonce === null || res.nonce === commit.nonce);
    if (!sameCommit) console.warn("[roulette] the revealed commitment differs from the one shown before the spin");
    verifySpin({
      serverSeed: res.serverSeed,
      serverSeedHash: res.serverSeedHash,
      clientSeed: res.clientSeed,
      nonce: res.nonce,
      bets: res.bets,
      pocket: res.pocket,
      totalWin: res.totalWin,
    })
      .then((v) => alive.current && setVerification(v.hashOk && v.outcomeOk && sameCommit ? "ok" : "fail"))
      .catch(() => alive.current && setVerification("fail"));

    const won: Record<string, number> = {};
    for (const b of res.results) if (b.win > 0) won[b.spot] = b.win;
    setResult({ spinId: res.spinId, pocket: res.pocket, totalWin: res.totalWin, total: res.total, won });
    setPhase("result");
    // this round is settled: its chips show the result for a moment, then the felt is cleared
    setSpent(true);
    if (sweepTimer.current) clearTimeout(sweepTimer.current);
    sweepTimer.current = setTimeout(sweep, res.totalWin > 0 ? SWEEP_MS.win : SWEEP_MS.lose);
    busy.current = false;
    if (process.env.NODE_ENV !== "production") {
      // dev: where a spin's time goes (request, flight, result), for the perf runs
      const w = window as unknown as { __roulette?: { spinLog?: Record<string, number>[] } };
      ((w.__roulette ??= {}).spinLog ??= []).push({ request: Math.round(tResponse - t0), flight: Math.round(tLanded - tResponse), total: Math.round(performance.now() - t0) });
    }
    d.highlight(res.pocket, res.totalWin > 0);
    if (res.creditPending) toast.warn("Win recorded", "Your points are queued and will arrive shortly.");

    const color = colorOf(res.pocket);
    const call = res.pocket === 0 ? "Zero, green." : `${res.pocket}, ${color}.`;
    const settleBalance = () => {
      if (alive.current) setPurse((p) => answered(p, res));
    };
    // the camera stays on the wheel for a beat, then the board comes back
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusTimer.current = setTimeout(() => alive.current && d.focus("bet"), reduceMotion ? 300 : 2000);

    if (res.totalWin <= 0) {
      lossStreak.current += 1;
      const nudge = lossStreak.current % BREAK_NUDGE_EVERY === 0;
      setSay(`${call} ${pick(nudge ? LINES.breather : LINES.loss)}`);
      sfx.lose();
      settleBalance();
      guestAfter(0);
      return;
    }
    lossStreak.current = 0;
    const big = isBigWin(res.total, res.totalWin);
    setSay(`${call} The table pays ${fmt(res.totalWin)}.`);
    sfx.win(big);
    celebrate(res.total, res.totalWin);
    if (big) setBanner({ amount: res.totalWin, key: Date.now() });
    const ms = reduceMotion ? 0 : big ? 1800 : 700;
    countUp(res.totalWin, ms, settleBalance);
    if (big) setTimeout(() => alive.current && setBanner((b) => (b && b.amount === res.totalWin ? null : b)), ms + 1600);
    guestAfter(ms + (big ? 1600 : 0));
  };

  /** whatever throws on the way (a driver, the browser), the table comes back: no spin stays "in the air" */
  const spin = async (again?: Layout) => {
    try {
      await runSpin(again);
    } catch (e) {
      console.error("[roulette] spin failed", e);
      if (!busy.current || !alive.current) return;
      busy.current = false;
      sweep();
      setPhase("betting");
      setResult(null);
      setGuestShowing(false);
      setPurse(serverPurse);
      setSay(LINES.idle);
      toast.bad("The table tripped", "Checking your points. Spin again when you’re ready.");
      void loadState();
    }
  };

  const spinAgain = async () => {
    if (lastLayout) await spin(lastLayout);
  };

  const spinRef = useRef(spin);
  useEffect(() => {
    spinRef.current = spin;
  });

  /** a line that holds for as long as the table is in that state; otherwise the croupier's last word */
  const standing = (() => {
    if (phase === "spinning") return null;
    if ((status === "signedOut" || guestMode) && guestPhase(guest) === "locked" && !guestShowing) return LINES.lastTry;
    if (removing) return LINES.removing;
    if (phase === "betting" && total === 0 && status === "ready") return touch ? LINES.emptyTouch : LINES.empty;
    return null;
  })();

  return {
    // signed out with a guest try that can spin here: "loading" for the moment it takes to switch
    status: status === "signedOut" && guestCanPlay(guest, "roulette") ? ("loading" as const) : status,
    /** the guest try (games/shared/guest.ts): `mode` the table runs locally; `showing` this page's spin is still on screen */
    guest: { mode: guestMode, session: guest, phase: guestPhase(guest), showing: guestShowing },
    balance,
    serverBalance,
    pay,
    /** both balances, as the server last said */
    purse: serverPurse,
    hash,
    nonce,
    recent,
    chip,
    layout,
    total,
    history,
    lastLayout,
    phase,
    result,
    clientSeed,
    seedValid,
    muted,
    reduceMotion,
    say: notice ?? standing ?? say,
    banner,
    lastSpin,
    verification,
    canSpin,
    canSpinAgain,
    lastTotal,
    canAfford,
    winId,
    stageReady,
    // actions
    spin,
    spinAgain,
    spinRef,
    place,
    remove,
    tap,
    removing,
    setRemoving,
    /** the last round's chips are on the felt until the sweep */
    spent,
    undo,
    clear,
    rebet,
    double,
    setChip,
    toggleMute,
    setClientSeed,
    newClientSeed: () => setClientSeed(newSeed()),
    retry: () => {
      setStatus("loading");
      void loadState();
    },
  };
}
