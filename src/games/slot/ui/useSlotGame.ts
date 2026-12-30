"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { BET_STEPS, DEFAULT_BET, LINE_RULES, PAYLINES, SCATTER, WILD, WIN_TIERS, type SymbolId } from "../config";
import { gridFromStops } from "../engine";
import { randomHex, verifySpin, CLIENT_SEED_RE } from "../fair";
import type { RecentSpin, SlotError, SlotState, SpinResponse } from "../types";
import { artCredits, useSymbolArt, type SymbolArtMap } from "./symbols";
import { applyFaces, setFaceOwner, useFaces } from "./faces";
import { leave as leaveSound, loadMuted, setMuted as persistMuted, sfx, unlockAudio } from "./sound";
import { celebrate, endCelebration } from "../../shared/bigWinRule";
import type { Verification } from "./Fairness";
import { toast } from "@/components/Toast";
import { casino, type CasinoControls } from "@/casino/contract";
import { GUEST_TRIAL, guestCanPlay, guestPhase, guestStoreOf } from "../../shared/guest";
import { endGuestTryAfter, useGuestLock, useGuestSession, useSignedInAs } from "../../shared/useGuest";
import { usePayWith } from "../../shared/PayWith";
import { NO_PURSE, amountIn, answered, purseOf, spent, type Purse } from "../../shared/purse";
import { guestSlot } from "./guestSlot";
import { spinsNow, spinsWait, type SpinsLeft } from "./spinsLeft";

/**
 * All of the slot's game logic, with no opinion about how reels are drawn.
 *
 * The money path (state fetch, the spin request and its retries, seeds,
 * browser-side verification, balance bookkeeping) is unchanged from the
 * original SlotGame; only the reel calls go through a `ReelsDriver`, which is
 * either the DOM reels or the 3D cabinet (`casino.controls.cabinet`).
 */

export type Tier = "small" | "nice" | "big" | "mega";
export type WinCell = readonly [reel: number, row: number];
export type Status = "loading" | "signedOut" | "ready" | "error";

export interface ReelsDriver {
  /** start every reel spinning, open-ended */
  startSpin(): void;
  /** land on grid[reel][row]; resolves when the last reel has settled */
  stop(grid: SymbolId[][], opts: { staggerMs: number; anticipationReel: number | null }): Promise<void>;
  /** show a grid with no spin */
  show(grid: SymbolId[][]): void;
  /** light winning cells; empty clears */
  highlight(cells: readonly WinCell[], tier: Tier | null): void;
}

export const MIN_SPIN_MS = 1100; // reels always spin at least this long
export const STAGGER_MS = 360; // gap between reel stops
export const ANTICIPATION_MS = 1500; // extra hunting time on the last reel
const RETRY_DELAY_MS = 700;
/** a wait the server asks for, up to this long, is spent with the reels turning instead of an error */
const PATIENT_MS = 8_000;
const BREAK_NUDGE_EVERY = 8; // straight losses before the machine suggests a break
const STOP_TIMEOUT_MS = 9000; // a driver that never resolves (stage torn down mid-spin) can't hold a spin hostage
const LEVER_TIMEOUT_MS = 1800;
/** delay before the win counter starts: the cabinet's hit-stop plus a beat of the line drawing */
const COUNT_LEAD_MS: Partial<Record<Tier, number>> = { nice: 150, big: 230, mega: 260 };
export const ATTRACT_GRID = gridFromStops([6, 30, 52]);

/** `left`: spins this wallet may still start (the proxy says so with every spin) */
type ApiResult<T> = { ok: true; data: T; left?: SpinsLeft } | { ok: false; status: number; err: SlotError };

// the machine's voice (research/lore/COPY-IDEAS.md): "aw dangit", never "keep going"
const LINES = {
  idle: "Let’s go simping.",
  spinning: ["Devotion in progress…", "The reels are turning…"],
  loss: ["No match this time.", "Nothing lined up. Devotion is a long game.", "Not this spin.", "No line on that one."],
  small: ["A little devotion, returned."],
  nice: ["The reels line up.", "Points for the faithful."],
  big: ["The machine bows to you."],
  mega: ["The cult is pleased."],
  breather: ["No match again. Taking a break is always a good move.", "The machine will still be here tomorrow."],
} as const;

export const fmt = (n: number) => n.toLocaleString("en-US");
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const newSeed = () => randomHex(8);
/** resolve when `p` settles or after `ms`, whichever comes first; never rejects */
const settle = (p: Promise<unknown> | undefined, ms: number) =>
  Promise.race([Promise.resolve(p).then(() => undefined, () => undefined), sleep(ms)]);

export function tierFor(win: number, bet: number): Tier | null {
  if (win <= 0) return null;
  const m = win / bet;
  if (m >= WIN_TIERS.mega) return "mega";
  if (m >= WIN_TIERS.big) return "big";
  if (m >= WIN_TIERS.nice) return "nice";
  return "small"; // got something back, but less than the bet: no fanfare
}

/**
 * Should the last reel hunt? Only when something rare is one symbol away: two
 * love letters showing, or a 100x+ line (Monad or SIMP) on the first two reels.
 * That is roughly 1 spin in 11, so the moment stays special.
 */
export function anticipationReel(grid: SymbolId[][]): number | null {
  const last = grid.length - 1;
  let letters = 0;
  for (let r = 0; r < last; r++) for (const s of grid[r]) if (s === SCATTER) letters++;
  if (letters >= last) return last;
  const big = LINE_RULES.filter((r) => r.pays >= 100);
  for (const rows of PAYLINES) {
    const cells = rows.slice(0, last).map((row, reel) => grid[reel][row]);
    if (cells.includes(SCATTER)) continue;
    if (big.some((rule) => cells.every((c) => c === WILD || rule.members.includes(c)))) return last;
  }
  return null;
}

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
    if (r.ok) {
      const m = /^(\d+),(\d+)(?:,(\d+))?$/.exec(r.headers.get("x-spins-left") ?? "");
      return { ok: true, data: data as T, ...(m ? { left: { hour: Number(m[1]), day: Number(m[2]), ...(m[3] ? { extra: Number(m[3]) } : {}) } } : {}) };
    }
    return { ok: false, status: r.status, err: { code: "server", error: "Something went wrong. Try again in a moment.", ...(data as object) } as SlotError };
  } catch {
    return { ok: false, status: 0, err: { code: "server", error: "You seem to be offline. Check your connection and try again." } };
  }
}

/**
 * Send one spin. The server treats (seed commitment, your seed, bet) as one
 * spin no matter how often it arrives, so when a request fails without an
 * answer (offline, timeout, 5xx, "busy") we send the IDENTICAL body once more:
 * if the first attempt did land, the retry returns that same spin.
 * Only a rotated commitment ("stale-commit") starts over, with a brand-new seed.
 */
async function postSpin(bet: number, seed: string, hash: string, sp: boolean): Promise<{ r: ApiResult<SpinResponse>; seed: string }> {
  const send = (clientSeed: string, serverSeedHash: string) =>
    api<SpinResponse>("/api/games/slot/spin", { method: "POST", body: JSON.stringify({ bet, clientSeed, serverSeedHash, ...(sp ? { sp: true } : {}) }) });

  let r = await send(seed, hash);
  // late in a long session the server spaces rounds out (playrules.ts): nothing was used up, so wait and send it again
  if (!r.ok && r.err.code === "rate-limited" && r.err.retryAfterMs && r.err.retryAfterMs <= PATIENT_MS) {
    await sleep(r.err.retryAfterMs + 60);
    r = await send(seed, hash);
  }
  if (!r.ok && (r.status === 0 || r.status >= 500 || r.err.code === "busy")) {
    await sleep(RETRY_DELAY_MS);
    r = await send(seed, hash);
  }
  let sent = seed;
  if (!r.ok && r.err.code === "stale-commit" && r.err.serverSeedHash) {
    sent = newSeed();
    r = await send(sent, r.err.serverSeedHash);
  }
  return { r, seed: sent };
}

function readPref<T>(key: string, ok: (v: unknown) => v is T, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const v = JSON.parse(raw) as unknown;
      if (ok(v)) return v;
    }
  } catch {}
  return fallback;
}
function writePref(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
}

const NOOP_DRIVER: ReelsDriver = { startSpin() {}, stop: async () => {}, show() {}, highlight() {} };

/** the stage's controls and intro flag, as React state */
export function useCasino(): { controls: CasinoControls | null; introDone: boolean } {
  const controls = useSyncExternalStore(casino.subscribe, () => casino.controls, () => null);
  const introDone = useSyncExternalStore(casino.subscribe, () => casino.introDone, () => false);
  return { controls, introDone };
}

export type SlotGameApi = ReturnType<typeof useSlotGame>;

/**
 * @param domDriver  the DOM reels' driver (null while they aren't mounted)
 * @param stageExpected  true when a 3D stage is (or will be) on screen: spins wait for its intro
 * @param introGraceOver  the stage's intro has run long enough: unlock spins even without `introDone`
 */
export function useSlotGame({
  domDriver,
  stageExpected,
  introGraceOver = false,
}: {
  domDriver: RefObject<ReelsDriver | null>;
  stageExpected: boolean;
  introGraceOver?: boolean;
}) {
  const { art: baseArt, ready: artReady } = useSymbolArt();
  const faces = useFaces();
  const art: SymbolArtMap = useMemo(() => applyFaces(baseArt, faces), [baseArt, faces]);
  const { controls, introDone } = useCasino();

  const busy = useRef(false);
  const alive = useRef(true);
  // the "this spin" readout: the win count-up writes straight into the element with this id
  const winId = `slot-win-${useId().replace(/[^\w-]/g, "")}`;
  const winNode = () => document.getElementById(winId);
  const countCancel = useRef<(() => void) | null>(null);
  const lossStreak = useRef(0);
  const lineTurn = useRef(0);

  const [status, setStatus] = useState<Status>("loading");
  const statusRef = useRef<Status>("loading");
  /** state asked again and again without a commitment: a little later each time */
  const [tries, setTries] = useState(0);
  const [purse, setPurse] = useState<Purse>(NO_PURSE); // what the readout shows (lags during win count-up)
  const [serverPurse, setServerPurse] = useState<Purse>(NO_PURSE); // the balances the server last confirmed
  const [hash, setHash] = useState<string | null>(null);
  const [recent, setRecent] = useState<RecentSpin[]>([]);
  const [bet, setBet] = useState(DEFAULT_BET);
  const [clientSeed, setClientSeed] = useState("");
  const [muted, setMutedState] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);

  const [spinning, setSpinning] = useState(false);
  const [grid, setGrid] = useState<SymbolId[][]>(ATTRACT_GRID);
  const [winCells, setWinCells] = useState<ReadonlySet<string>>(() => new Set());
  const [winLines, setWinLines] = useState<number[]>([]);
  const [lastWin, setLastWin] = useState(0);
  const [tier, setTier] = useState<Tier | null>(null);
  const [say, setSay] = useState<string>(LINES.idle);
  const [banner, setBanner] = useState<{ tier: Tier; amount: number; key: number } | null>(null);
  const [lastSpin, setLastSpin] = useState<SpinResponse | null>(null);
  const [toldSpin, setToldSpin] = useState<SpinResponse | null>(null); // the last spin whose win has been counted out (the tray waits for it)
  const [verification, setVerification] = useState<Verification>("none");
  const [spinsLeft, setSpinsLeft] = useState<SpinsLeft | null>(null);
  // used up: Spin stays grey until the next hour or day begins, then the count is open again
  useEffect(() => {
    const wait = spinsLeft && spinsWait(spinsLeft, Date.now());
    if (!wait) return;
    const t = setTimeout(() => setSpinsLeft(null), wait + 1000);
    return () => clearTimeout(t);
  }, [spinsLeft]);

  /**
   * Guest mode (games/shared/guest.ts): the server says signed out and a guest try is started, so
   * the machine runs here (./guestSlot) for pretend points; nothing is sent. Each try is one
   * spin, over once its result has been on screen (`guestShowing` until then).
   */
  const guest = useGuestSession("slot");
  const guestApi = useMemo(() => guestSlot(guestStoreOf("slot")), []);
  const guestRef = useRef(false);
  const [guestMode, setGuestMode] = useState(false);
  const [guestShowing, setGuestShowing] = useState(false);
  const guestUnlock = useRef<(() => void) | null>(null);
  useGuestLock("slot", guest, guestShowing);
  useEffect(() => () => guestUnlock.current?.(), []);

  /** next line from a set, in rotation (no repeats back to back) */
  const pick = (set: readonly string[]) => set[lineTurn.current++ % set.length];

  // ── boot: prefs, motion preference, server state ─────────────────────────
  useEffect(() => {
    alive.current = true;
    /* eslint-disable react-hooks/set-state-in-effect -- one-time hydration of browser-only prefs */
    setMutedState(loadMuted());
    setBet(readPref("simp-slot-bet", (v): v is number => typeof v === "number" && BET_STEPS.includes(v), DEFAULT_BET));
    setClientSeed(newSeed());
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
    const r = guestRef.current ? await guestApi.state() : await api<SlotState>("/api/games/slot/state");
    if (!alive.current) return null;
    if (r.ok) {
      setPurse(purseOf(r.data));
      setServerPurse(purseOf(r.data));
      setHash(r.data.serverSeedHash);
      setRecent(r.data.recent);
      setStatus("ready");
      setFaceOwner(guestRef.current ? null : r.data.address);
      setTries(0);
      return r.data;
    }
    if (r.status === 401) {
      setStatus("signedOut");
      setSpinsLeft(null); // that wallet's count
      setFaceOwner(null);
    } else if (statusRef.current === "ready") {
      // a machine already open stays open: no commitment until the server answers, so this keeps asking
      setHash(null);
      setSay("Lost the connection. Checking the machine again…");
    } else setStatus("error");
    return null;
  }, [guestApi]);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    void loadState(); // fetch on mount
  }, [loadState]);

  // signed out, and a guest try that can still spin here: switch to the local machine (no request)
  useEffect(() => {
    if (status !== "signedOut" || guestRef.current || !guestCanPlay(guest, "slot")) return;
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
    // a guest's pretend spin is not this wallet's last one
    setLastSpin(null);
    setToldSpin(null);
    void loadState();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new sign-in moves it
  }, [signedInAs]);

  // any 5xx (storage not configured yet, a cold store) is "warming up": look again quietly now and then
  useEffect(() => {
    if (status !== "error") return;
    const t = setInterval(() => void loadState(), 20000);
    return () => clearInterval(t);
  }, [status, loadState]);

  // no commitment yet means a spin is still settling on the server: ask again shortly
  useEffect(() => {
    if (status !== "ready" || hash !== null || spinning) return;
    const t = setTimeout(() => {
      const next = () => alive.current && setTries((n) => n + 1);
      if (document.hidden) next();
      else void loadState().then((d) => d?.serverSeedHash || next());
    }, Math.min(10_000, Math.round(1500 * 1.5 ** Math.min(tries, 6))));
    return () => clearTimeout(t);
  }, [status, hash, spinning, tries, loadState]);

  // a cabinet that registers (or re-registers after a quality change) shows what's true now
  const gridRef = useRef(grid);
  useEffect(() => {
    gridRef.current = grid;
  }, [grid]);
  useEffect(() => {
    // a stage may register before its cabinet has mounted, so the handle can still be missing
    if (controls && !busy.current) (controls.cabinet as ReelsDriver | null)?.show(gridRef.current);
  }, [controls]);

  const changeBet = (dir: 1 | -1) => {
    const i = BET_STEPS.indexOf(bet);
    const next = BET_STEPS[Math.min(BET_STEPS.length - 1, Math.max(0, i + dir))];
    if (next !== bet) {
      setBet(next);
      writePref("simp-slot-bet", next);
      unlockAudio();
      sfx.press();
    }
  };

  const toggleMute = () => {
    const m = !muted;
    setMutedState(m);
    persistMuted(m);
    if (!m) unlockAudio();
  };

  // ── win count-up: writes text directly, no React renders per frame ───────
  const countUp = (to: number, ms: number, onDone: () => void) => {
    countCancel.current?.();
    const el = winNode();
    if (!el || ms <= 0) {
      if (el) el.textContent = fmt(to);
      onDone();
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    let lastTick = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const eased = 1 - Math.pow(1 - k, 3);
      el.textContent = fmt(Math.round(to * eased));
      if (t - lastTick > 70 && k < 1) {
        lastTick = t;
        sfx.countTick();
      }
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

  /** Points or sPoints: which balance the next spin comes from (games/shared/PayWith.tsx) */
  const pay = usePayWith(status === "ready" ? serverPurse : null, guestMode);
  const balance = amountIn(purse, pay.sp);
  const serverBalance = amountIn(serverPurse, pay.sp);
  const canAfford = serverBalance >= bet;
  const seedValid = CLIENT_SEED_RE.test(clientSeed);
  /** with a stage on screen, spins wait for its intro and its controls */
  const stageReady = !stageExpected || (!!controls && (introDone || introGraceOver));
  /** a guest with a try to play (the last one's result has been seen) */
  const guestReady = !guestMode || guestPhase(guest) === "ready";
  /** the hour's or the day's spins are used up (a guest's tries have their own count) */
  const spinsOut = !guestMode && !!spinsLeft && spinsNow(spinsLeft) <= 0;
  const canSpin = status === "ready" && !!hash && canAfford && seedValid && artReady && stageReady && guestReady && !spinsOut;

  // ── the spin ──────────────────────────────────────────────────────────────
  const runSpin = async () => {
    if (busy.current || !canSpin || !hash) return;
    // a guest: storage as it is now
    if (guestRef.current && guestPhase(guestStoreOf("slot").get()) !== "ready") return;
    busy.current = true;
    if (guestRef.current) setGuestShowing(true);
    /** a guest's spin has had its result on screen (after the hold): on to the next try, or the locked card */
    const guestAfter = (ms: number) => {
      if (!guestRef.current) return;
      guestUnlock.current?.();
      guestUnlock.current = endGuestTryAfter("slot", ms + GUEST_TRIAL.resultHoldMs, (s) => {
        if (!alive.current) return;
        setGuestShowing(false);
        // the next try starts with the full pretend points
        if (s && guestPhase(s) === "ready") {
          setPurse(purseOf(s));
          setServerPurse(purseOf(s));
        }
      });
    };
    unlockAudio();
    endCelebration();
    countCancel.current?.();
    setSpinning(true);
    setWinCells(new Set());
    setWinLines([]);
    setBanner(null);
    setLastWin(0);
    setTier(null);
    setSay(pick(LINES.spinning));
    const w = winNode();
    if (w) w.textContent = "0";
    const before = serverPurse;
    const sp = pay.sp;
    const startGrid = grid;
    setPurse(spent(before, bet, sp)); // show the bet leaving right away

    // one driver for the whole spin, even if the stage comes or goes meanwhile
    const stage = casino.controls;
    // spinning while the intro still runs (unlocked by the grace timer): end the intro first, so its own
    // attract spin can't land on the drums after this spin's result
    if (stage && !casino.introDone) stage.skipIntro();
    const reels: ReelsDriver = stage?.cabinet ?? domDriver.current ?? NOOP_DRIVER;
    reels.highlight([], null);

    // the minimum spin time counts from when the reels actually start moving
    let t0 = performance.now();
    sfx.spinStart();
    // the lever is pulled while the request is in flight; reels start once it lands
    let pulled: Promise<void> = Promise.resolve();
    if (stage) {
      sfx.lever();
      pulled = settle(stage.pullLever(), LEVER_TIMEOUT_MS).then(() => {
        t0 = performance.now();
        reels.startSpin();
        if (!stage.cabinet && !reduceMotion) sfx.domReels();
      });
    } else {
      reels.startSpin();
      if (!reduceMotion) sfx.domReels(); // the 3D drums report their own motion
    }

    // Each spin uses a seed the server has never seen: the one shown (auto or
    // typed) for this spin, then a fresh one for the next. Reusing a seed would
    // let the server pick its next committed seed after already knowing yours.
    const seedNow = clientSeed;
    setClientSeed(newSeed());
    const { r, seed: sentSeed } = guestRef.current ? { r: await guestApi.spin(bet, seedNow, hash), seed: seedNow } : await postSpin(bet, seedNow, hash, sp);
    await pulled;

    const elapsed = performance.now() - t0;
    if (elapsed < MIN_SPIN_MS) await sleep(MIN_SPIN_MS - elapsed);
    if (!alive.current) return;

    if (!r.ok) {
      // land back on what was showing, then ask the server what is true
      await settle(reels.stop(startGrid, { staggerMs: 120, anticipationReel: null }), STOP_TIMEOUT_MS);
      if (!alive.current) return;
      sfx.stopWhir();
      sfx.error();
      setGrid(startGrid.map((c) => [...c]));
      setPurse(before);
      // no answer: the spin may have landed. Ask, and say so if it did
      const lost = r.status === 0 || r.status >= 500;
      if (r.status === 401) setStatus("signedOut");
      else
        void loadState().then((d) => {
          const found = lost && alive.current && d?.recent.find((x) => x.clientSeed === sentSeed);
          if (found) setSay(`That spin did go through: it paid ${fmt(found.totalWin)} on ${fmt(found.bet)}.`);
        });
      if (r.err.code === "insufficient") {
        setSay(sp ? "Not enough sPoints for this spin. Lower the bet or switch to Points." : "Not enough points for this spin. Lower the bet or earn more in the portal.");
      } else {
        setSay(LINES.idle);
        // the proxy's answer; with a wait: this wallet's spins are used up. Without: the games rest
        if ((r.err.code as string) === "resting") {
          const wait = r.err.retryAfterMs;
          if (wait) setSpinsLeft({ hour: 0, day: 0, waitMs: wait });
          toast.warn(wait ? "No spins left for now" : "The games are resting", r.err.error);
        }
        else if (lost) toast.warn("No answer from the machine", "Checking whether that spin landed.");
        else toast.bad("That spin didn’t go through", r.err.error);
      }
      busy.current = false;
      setSpinning(false);
      setGuestShowing(false);
      return;
    }

    const res = r.data;
    const left = (r as { left?: SpinsLeft }).left; // a guest's local spin has none
    if (left) setSpinsLeft(left);
    setServerPurse((p) => answered(p, res));
    const antic = reduceMotion ? null : anticipationReel(res.grid);
    await settle(reels.stop(res.grid, { staggerMs: reduceMotion ? 120 : STAGGER_MS, anticipationReel: antic }), STOP_TIMEOUT_MS);
    if (!alive.current) return;
    sfx.stopWhir();
    setGrid(res.grid);
    setHash(res.nextServerSeedHash);
    if (!res.nextServerSeedHash || res.balance === null) void loadState();
    setLastSpin(res);
    setRecent((prev) =>
      [
        {
          spinId: res.spinId,
          at: Date.now(),
          bet: res.bet,
          totalWin: res.totalWin,
          stops: res.stops,
          clientSeed: res.clientSeed,
          serverSeed: res.serverSeed,
          serverSeedHash: res.serverSeedHash,
        },
        ...prev.filter((p) => p.spinId !== res.spinId),
      ].slice(0, 20),
    );

    // verify in the browser, independently of the server
    setVerification("checking");
    verifySpin({
      serverSeed: res.serverSeed,
      serverSeedHash: res.serverSeedHash,
      clientSeed: res.clientSeed,
      bet: res.bet,
      stops: res.stops,
      totalWin: res.totalWin,
    })
      .then((v) => alive.current && setVerification(v.hashOk && v.outcomeOk ? "ok" : "fail"))
      .catch(() => alive.current && setVerification("fail"));

    const won = tierFor(res.totalWin, res.bet);
    if (res.creditPending) toast.warn("Win recorded", "Your points are queued and will arrive shortly.");
    busy.current = false;
    setSpinning(false);
    casino.controls?.react(won ?? "loss");

    if (!won) {
      lossStreak.current += 1;
      const nudge = lossStreak.current % BREAK_NUDGE_EVERY === 0;
      setSay(pick(nudge ? LINES.breather : LINES.loss));
      sfx.lose();
      setPurse((p) => answered(p, res));
      setToldSpin(res);
      guestAfter(0);
      return;
    }
    lossStreak.current = 0;
    setSay(pick(LINES[won]));
    const cells = new Set<string>();
    for (const w of res.lineWins) PAYLINES[w.line].forEach((row, reel) => cells.add(`${reel}:${row}`));
    if (res.scatterWin > 0) res.grid.forEach((col, reel) => col.forEach((s, row) => s === SCATTER && cells.add(`${reel}:${row}`)));
    setWinCells(cells);
    setWinLines(res.lineWins.map((w) => w.line));
    setLastWin(res.totalWin);
    setTier(won);
    reels.highlight(
      [...cells].map((k) => k.split(":").map(Number) as unknown as WinCell),
      won,
    );
    const showBanner = won === "big" || won === "mega";
    if (won === "small") sfx.smallWin();
    else sfx.win(won);
    celebrate(res.bet, res.totalWin);
    if (showBanner) setBanner({ tier: won, amount: res.totalWin, key: Date.now() });
    const ms = reduceMotion ? 0 : won === "mega" ? 2600 : won === "big" ? 1700 : won === "nice" ? 650 : 300;
    const settleBalance = () => {
      if (!alive.current) return;
      setPurse((p) => answered(p, res));
      setToldSpin(res);
    };
    // the winning line leads (the cabinet holds for its hit-stop, then draws it); the counter follows a beat later
    const lead = reduceMotion ? 0 : (COUNT_LEAD_MS[won] ?? 0);
    if (lead > 0) {
      const t = setTimeout(() => {
        countCancel.current = null;
        countUp(res.totalWin, ms, settleBalance);
      }, lead);
      countCancel.current = () => {
        clearTimeout(t);
        countCancel.current = null;
        const el = winNode();
        if (el) el.textContent = fmt(res.totalWin);
        settleBalance();
      };
    } else countUp(res.totalWin, ms, settleBalance);
    if (showBanner) setTimeout(() => alive.current && setBanner((b) => (b && b.amount === res.totalWin ? null : b)), ms + 1400);
    guestAfter(lead + ms + (showBanner ? 1400 : 0));
  };

  /** whatever throws on the way (the cabinet, the browser), the machine comes back: no spin runs for ever */
  const spin = async () => {
    try {
      await runSpin();
    } catch (e) {
      console.error("[slot] spin failed", e);
      if (!busy.current || !alive.current) return;
      busy.current = false;
      setSpinning(false);
      setGuestShowing(false);
      setPurse(serverPurse);
      setSay(LINES.idle);
      toast.bad("The machine tripped", "Checking your points. Spin again when you’re ready.");
      void loadState();
    }
  };

  // the 3D lever (and anything else outside React) asks for a spin with a window event
  const spinRef = useRef(spin);
  useEffect(() => {
    spinRef.current = spin;
  });
  useEffect(() => {
    const onLever = () => void spinRef.current();
    window.addEventListener("simp:lever", onLever);
    return () => window.removeEventListener("simp:lever", onLever);
  }, []);

  const credits = useMemo(() => artCredits(art), [art]);

  return {
    // state (signed out with a guest try that can spin here: "loading" for the moment it takes to switch)
    status: status === "signedOut" && guestCanPlay(guest, "slot") ? ("loading" as const) : status,
    /** the guest try (games/shared/guest.ts): `mode` the machine runs locally; `showing` this page's spin is still on screen */
    guest: { mode: guestMode, session: guest, phase: guestPhase(guest), showing: guestShowing },
    balance,
    serverBalance,
    pay,
    /** both balances, as the server last said */
    purse: serverPurse,
    bet,
    hash,
    recent,
    clientSeed,
    seedValid,
    muted,
    reduceMotion,
    spinning,
    grid,
    winCells,
    winLines,
    lastWin,
    tier,
    say,
    banner,
    lastSpin,
    toldSpin,
    verification,
    /** null until this page's first spin */
    spinsLeft,
    art,
    artReady,
    credits,
    canAfford,
    canSpin,
    stageReady,
    introDone,
    controls,
    winId,
    // actions
    spin,
    changeBet,
    toggleMute,
    setClientSeed,
    newClientSeed: () => setClientSeed(newSeed()),
    retry: () => {
      setStatus("loading");
      void loadState();
    },
  };
}
