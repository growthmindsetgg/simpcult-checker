/**
 * The guest trial: a visitor who isn't signed in plays ONE round of ONE game with pretend points.
 *
 * Client-only, on purpose. There is no API route, no Redis, no analytics: the guest's name, pretend
 * balance and round live in this browser's localStorage under `GUEST_TRIAL.storageKey` and are
 * never sent anywhere (no request body, header or URL carries them). Every game page reads the same
 * key, so the one round counts across all of them: the three live games (chog-fight,
 * molandak-race, moncock-fight) and the solo tables (slot, roulette, blackjack).
 *
 * The rules, as pure functions over the stored session (the pages and the games' local stand-ins
 * call them; a refusal comes back as a reason to show):
 *  - a guest name is required to start: trimmed, `name.min`–`name.max` characters, letters,
 *    digits, space, `.`, `_`, `-` (guestNameError);
 *  - "one game" is the first round in which the guest places a stake. The round is written to
 *    storage with that first stake, so a reload (or another tab, or another game page) can't start
 *    a second one: every stake re-reads storage and must belong to that same round;
 *  - inside the round the game's usual betting applies (a live room's picks, top-ups and 5 s
 *    cancels; 21's doubles and splits), but the stakes can never add up to more than the guest's
 *    pretend balance, which starts at `startPoints` and never exceeds `maxPoints`;
 *  - cancelling every stake of the round gives the try back (the round is dropped, nothing used);
 *  - winnings are never credited. The result is shown as pretend ("you'd have won 1,870, pretend
 *    points, not kept"); the balance only moves by the stakes, so it can't pass `maxPoints`;
 *  - the result is stored the moment it is known (settleGuestRound) and the session locks only once
 *    it has been on screen (finishGuestRound). A locked session places nothing, on any page;
 *  - a live round whose result can no longer be read (the guest left for longer than a round) locks
 *    as "missed" once its `expiresAt` passes (expireGuestRound).
 *
 * Another try needs another browser or this site's storage cleared; real points need a sign-in.
 * That is all a client-only trial can promise, and the copy says so. A browser whose storage can't
 * be written isn't offered the trial at all (it could never be locked).
 *
 * Storage (JSON, one key, `v` must match): see GuestSession below.
 */

export const GUEST_TRIAL = {
  /** false: signed-out visitors see only "Sign in", as before the trial existed */
  enabled: true,
  /** pretend points a guest starts with */
  startPoints: 1_000,
  /** the most pretend points a guest can hold or stake in total */
  maxPoints: 1_000,
  /** rounds a guest plays before the session locks */
  rounds: 1,
  /** the guest name, counted in characters after trimming (inner runs of spaces become one) */
  name: { min: 2, max: 20 },
  /** letters (any script), digits, space, dot, underscore, hyphen */
  namePattern: /^[\p{L}\p{N} ._-]+$/u,
  /** the one localStorage key every game page shares; bump the version if the format changes */
  storageKey: "simp:guest:v1",
  /** the format version stored inside the value (a mismatch reads as no session) */
  version: 1,
  /** how long a finished round's result stays on screen before the session locks (ms) */
  resultHoldMs: 2_500,
} as const;

export type GuestTrialConfig = {
  enabled: boolean;
  startPoints: number;
  maxPoints: number;
  rounds: number;
  name: { min: number; max: number };
  namePattern: RegExp;
  storageKey: string;
  version: number;
  resultHoldMs: number;
};

export type GuestGame = "chog-fight" | "molandak-race" | "moncock-fight" | "slot" | "roulette" | "blackjack";

/** every game a guest can try: its name in copy, where it's played, and whether it's a live room */
export const GUEST_GAMES: Readonly<Record<GuestGame, { name: string; href: string; live: boolean }>> = {
  "chog-fight": { name: "Chog Fight", href: "/games/live?game=chog-fight", live: true },
  "molandak-race": { name: "Molandak Derby", href: "/games/live?game=molandak-race", live: true },
  "moncock-fight": { name: "Moncock Fight", href: "/games/live?game=moncock-fight", live: true },
  slot: { name: "the Simp Machine", href: "/games/slot", live: false },
  roulette: { name: "roulette", href: "/games/roulette", live: false },
  blackjack: { name: "21", href: "/games/blackjack", live: false },
};
export const isGuestGame = (g: unknown): g is GuestGame => typeof g === "string" && Object.hasOwn(GUEST_GAMES, g);

/** one stake on the round: a live pick or top-up; a solo game's bet, 21's double or split */
export type GuestStake = {
  /** 0, 1, 2… in the order placed */
  n: number;
  /** the contestant (live games); 0 for the solo games */
  pick: number;
  stake: number;
  at: number;
  status: "placed" | "cancelled" | "settled";
  /** what this stake would have returned (stake included), once settled */
  win?: number;
};

/** 21's hand, enough to replay it after a reload (the guest's own local seeds: pretend points) */
export type GuestHand = {
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  bet: number;
  actions: ("hit" | "stand" | "double" | "split")[];
};

export type GuestRound = {
  game: GuestGame;
  /** the live round's slot number, or the solo round's id */
  id: string;
  /** when the first stake was placed */
  placedAt: number;
  stakes: GuestStake[];
  /** live rounds: the public commitment the stakes were placed against */
  hash?: string;
  /** live rounds: after this the result can't be read any more, so the round locks as missed */
  expiresAt?: number;
  /** 21: the hand, to resume it after a reload */
  hand?: GuestHand;
  /** what the round would have returned (stakes included): undefined until known, null if missed */
  returned?: number | null;
  resultAt?: number;
};

export type GuestSession = {
  v: number;
  name: string;
  startedAt: number;
  /** pretend points not on a stake (never above maxPoints) */
  balance: number;
  /** rounds finished */
  played: number;
  /** the round under way, or the last one once the session is locked */
  round?: GuestRound;
  /** the previous round, when `rounds` allows more than one */
  last?: GuestRound;
  lockedAt?: number;
};

/**
 *  none: no session (offer the trial) · ready: started, no stake yet · playing: a round is under
 *  way · settled: its result is known, not yet shown long enough · locked: the try is used
 */
export type GuestPhase = "none" | "ready" | "playing" | "settled" | "locked";

export type GuestStep = { ok: true; session: GuestSession } | { ok: false; error: string };

const ok = (session: GuestSession): GuestStep => ({ ok: true, session });
const no = (error: string): GuestStep => ({ ok: false, error });
export const fmtPoints = (n: number) => Math.round(n).toLocaleString("en-US");

// ── the name ─────────────────────────────────────────────────────────────────

/** what is stored: Unicode-normalised, inner whitespace runs as one space, trimmed */
export const cleanGuestName = (raw: string): string => String(raw ?? "").normalize("NFC").replace(/\s+/gu, " ").trim();

/** why a name can't be used (null: it can) */
export function guestNameError(raw: string, cfg: GuestTrialConfig = GUEST_TRIAL): string | null {
  const name = cleanGuestName(raw);
  if (!name) return "Enter a guest name to start.";
  const len = [...name].length;
  if (len < cfg.name.min) return `Use at least ${cfg.name.min} characters.`;
  if (len > cfg.name.max) return `Use ${cfg.name.max} characters at most.`;
  if (!cfg.namePattern.test(name)) return "Use letters, numbers, spaces and . _ - only.";
  return null;
}

// ── reading the session ──────────────────────────────────────────────────────

export function guestPhase(s: GuestSession | null | undefined): GuestPhase {
  if (!s) return "none";
  if (s.lockedAt !== undefined) return "locked";
  if (!s.round) return "ready";
  return s.round.returned === undefined ? "playing" : "settled";
}

/** pretend points on the round (cancelled stakes hold nothing) */
export const guestStaked = (r: GuestRound | undefined): number => (r ? r.stakes.reduce((a, x) => a + (x.status === "cancelled" ? 0 : x.stake), 0) : 0);

/** this game's round is the guest's round (or there is none yet) */
export const guestRoundIs = (s: GuestSession | null | undefined, game: GuestGame, id?: string): boolean =>
  !!s?.round && s.round.game === game && (id === undefined || s.round.id === id);

/** a guest who could still place a stake on `game` (no round yet, or a round of this game under way) */
export function guestCanPlay(s: GuestSession | null | undefined, game: GuestGame): boolean {
  const ph = guestPhase(s);
  return ph === "ready" || (ph === "playing" && s!.round!.game === game);
}

/** why a stake of `amount` on `game`'s round `id` would be refused (null: it can go) */
export function stakeRefusal(s: GuestSession | null | undefined, game: GuestGame, id: string, amount: number, cfg: GuestTrialConfig = GUEST_TRIAL): string | null {
  if (!cfg.enabled) return "guest play is off right now. sign in to play.";
  if (!s) return "enter a guest name to start your try.";
  const ph = guestPhase(s);
  if (ph === "locked" || ph === "settled") return "your guest try is used. sign in to keep playing.";
  if (!Number.isSafeInteger(amount) || amount <= 0) return "that stake isn't valid.";
  if (s.round && s.round.game !== game) return `your guest try is under way in ${GUEST_GAMES[s.round.game].name}. finish it there.`;
  if (s.round && s.round.id !== id) return "your guest try is on another round of this game.";
  if (amount > s.balance) return s.balance > 0 ? `that's more than your ${fmtPoints(s.balance)} pretend points left.` : "no pretend points left for another stake.";
  if (guestStaked(s.round) + amount > cfg.maxPoints) return `guests can stake ${fmtPoints(cfg.maxPoints)} pretend points at most.`;
  return null;
}

/** why a chip of `amount` is off for this guest (null: it can be used) */
export function guestChipRefusal(s: GuestSession | null | undefined, amount: number, cfg: GuestTrialConfig = GUEST_TRIAL): string | null {
  if (!s) return null;
  if (amount > Math.min(s.balance, cfg.maxPoints - guestStaked(s.round)))
    return s.balance > 0 ? `guests have ${fmtPoints(s.balance)} pretend points left` : "no pretend points left";
  return null;
}

// ── the steps ────────────────────────────────────────────────────────────────

/** start (or rename) a guest session; a used one can't start again */
export function startGuest(prev: GuestSession | null, rawName: string, now: number, cfg: GuestTrialConfig = GUEST_TRIAL): GuestStep {
  if (!cfg.enabled) return no("Guest play is off right now. Sign in to play.");
  const err = guestNameError(rawName, cfg);
  if (err) return no(err);
  const name = cleanGuestName(rawName);
  const ph = guestPhase(prev);
  if (ph === "locked" || ph === "settled") return no("Your guest try is used. Sign in to keep playing.");
  if (ph === "playing") return no("Your guest try is already under way.");
  if (ph === "ready") return ok({ ...prev!, name });
  return ok({ v: cfg.version, name, startedAt: now, balance: Math.min(cfg.startPoints, cfg.maxPoints), played: 0 });
}

export type PlaceStake = {
  game: GuestGame;
  id: string;
  amount: number;
  /** the contestant (live); 0 for the solo games */
  pick?: number;
  at: number;
  hash?: string;
  expiresAt?: number;
  hand?: GuestHand;
};

/** take a stake: the first one records the round (the try is now under way) */
export function placeGuestStake(s: GuestSession | null, p: PlaceStake, cfg: GuestTrialConfig = GUEST_TRIAL): GuestStep {
  const why = stakeRefusal(s, p.game, p.id, p.amount, cfg);
  if (why) return no(why);
  const cur = s!;
  const round: GuestRound = cur.round ?? {
    game: p.game,
    id: p.id,
    placedAt: p.at,
    stakes: [],
    ...(p.hash !== undefined ? { hash: p.hash } : {}),
    ...(p.expiresAt !== undefined ? { expiresAt: p.expiresAt } : {}),
  };
  const stake: GuestStake = { n: round.stakes.length, pick: p.pick ?? 0, stake: p.amount, at: p.at, status: "placed" };
  return ok({ ...cur, balance: cur.balance - p.amount, round: { ...round, stakes: [...round.stakes, stake], ...(p.hand ? { hand: p.hand } : {}) } });
}

/** give one stake back; with none left holding, the round is dropped and the try isn't used */
export function cancelGuestStake(s: GuestSession | null, c: { game: GuestGame; id: string; n: number }): GuestStep {
  if (guestPhase(s) !== "playing" || !guestRoundIs(s, c.game, c.id)) return no("nothing to cancel.");
  const cur = s!;
  const r = cur.round!;
  const x = r.stakes.find((y) => y.n === c.n);
  if (!x || x.status !== "placed") return no("that stake can't be cancelled.");
  const stakes = r.stakes.map((y) => (y.n === c.n ? { ...y, status: "cancelled" as const } : y));
  const balance = cur.balance + x.stake;
  if (!stakes.some((y) => y.status === "placed")) {
    const rest: GuestSession = { ...cur, balance };
    delete rest.round;
    return ok(rest);
  }
  return ok({ ...cur, balance, round: { ...r, stakes } });
}

/**
 * The round's result is known. `wins` (by stake number) or `returned` (the round's total): what it
 * would have paid back, stakes included; `returned: null` means the result was missed. Nothing is
 * credited: the balance stays what the stakes left.
 */
export function settleGuestRound(
  s: GuestSession | null,
  r: { game: GuestGame; id: string; at: number } & ({ wins: Readonly<Record<number, number>> } | { returned: number | null }),
): GuestStep {
  if (guestPhase(s) !== "playing" || !guestRoundIs(s, r.game, r.id)) return no("there's no round to settle.");
  const cur = s!;
  const round = cur.round!;
  if ("wins" in r) {
    let returned = 0;
    const stakes = round.stakes.map((x) => {
      if (x.status !== "placed") return x;
      const win = Math.max(0, Math.floor(r.wins[x.n] ?? 0));
      returned += win;
      return { ...x, status: "settled" as const, win };
    });
    return ok({ ...cur, round: { ...round, stakes, returned, resultAt: r.at } });
  }
  const returned = r.returned === null ? null : Math.max(0, Math.floor(r.returned));
  const stakes = returned === null ? round.stakes : round.stakes.map((x) => (x.status === "placed" ? { ...x, status: "settled" as const } : x));
  return ok({ ...cur, round: { ...round, stakes, returned, resultAt: r.at } });
}

/** a solo game's whole round in one write: the stake and its result (a reload can't split them) */
export function playGuestRound(s: GuestSession | null, p: PlaceStake & { returned: number }, cfg: GuestTrialConfig = GUEST_TRIAL): GuestStep {
  const placed = placeGuestStake(s, p, cfg);
  if (!placed.ok) return placed;
  return settleGuestRound(placed.session, { game: p.game, id: p.id, at: p.at, returned: p.returned });
}

/** 21: the hand's moves so far */
export function updateGuestHand(s: GuestSession | null, id: string, actions: GuestHand["actions"]): GuestStep {
  if (guestPhase(s) !== "playing" || !guestRoundIs(s, "blackjack", id) || !s!.round!.hand) return no("there's no hand to play.");
  const cur = s!;
  return ok({ ...cur, round: { ...cur.round!, hand: { ...cur.round!.hand!, actions: [...actions] } } });
}

/**
 * The result has been on screen: the round is over. With `rounds` used up the session locks (the
 * round stays, for the locked card's result); otherwise the next round may start.
 */
export function finishGuestRound(s: GuestSession | null, at: number, cfg: GuestTrialConfig = GUEST_TRIAL): GuestStep {
  if (guestPhase(s) !== "settled") return no("the result isn't in yet.");
  const cur = s!;
  const played = cur.played + 1;
  if (played >= cfg.rounds) return ok({ ...cur, played, lockedAt: at });
  const { round, ...rest } = cur;
  return ok({ ...rest, played, last: round });
}

/** a live round whose result can't be read any more: it ends as missed and the session moves on */
export function expireGuestRound(s: GuestSession | null, now: number, cfg: GuestTrialConfig = GUEST_TRIAL): GuestStep {
  const r = s?.round;
  if (guestPhase(s) !== "playing" || !r || r.expiresAt === undefined || now <= r.expiresAt) return no("the round is still running.");
  const settled = settleGuestRound(s, { game: r.game, id: r.id, at: now, returned: null });
  return settled.ok ? finishGuestRound(settled.session, now, cfg) : settled;
}

// ── copy ─────────────────────────────────────────────────────────────────────

/** the round's result, said as pretend: "you'd have won 1,870 on 1,000 staked (+870). pretend points, not kept." */
export function guestResultLine(r: GuestRound | undefined): string {
  if (!r || r.returned === undefined) return "";
  if (r.returned === null) return "you left before the result came in, so it wasn't kept either way.";
  const staked = guestStaked(r);
  const back = r.returned;
  if (back === 0) return `you'd have lost ${fmtPoints(staked)}. pretend points: nothing real moved.`;
  if (back > staked) return `you'd have won ${fmtPoints(back)} on ${fmtPoints(staked)} staked (+${fmtPoints(back - staked)}). pretend points, not kept.`;
  if (back === staked) return `you'd have got your ${fmtPoints(staked)} back. pretend points.`;
  return `you'd have got ${fmtPoints(back)} back on ${fmtPoints(staked)} staked (−${fmtPoints(staked - back)}). pretend points.`;
}

// ── storage ──────────────────────────────────────────────────────────────────

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const optNum = (v: unknown) => v === undefined || isNum(v);
const HAND_ACTIONS = new Set(["hit", "stand", "double", "split"]);

function validStake(v: unknown): v is GuestStake {
  if (!isObj(v)) return false;
  return (
    isInt(v.n) && v.n >= 0 && isInt(v.pick) && v.pick >= 0 && isInt(v.stake) && v.stake > 0 && isNum(v.at) &&
    (v.status === "placed" || v.status === "cancelled" || v.status === "settled") && (v.win === undefined || (isInt(v.win) && v.win >= 0))
  );
}

function validHand(v: unknown): v is GuestHand {
  if (!isObj(v)) return false;
  return (
    typeof v.serverSeed === "string" && typeof v.serverSeedHash === "string" && typeof v.clientSeed === "string" && isInt(v.nonce) && isInt(v.bet) && v.bet > 0 &&
    Array.isArray(v.actions) && v.actions.length <= 40 && v.actions.every((a) => typeof a === "string" && HAND_ACTIONS.has(a))
  );
}

function validRound(v: unknown, cfg: GuestTrialConfig): v is GuestRound {
  if (!isObj(v)) return false;
  if (!isGuestGame(v.game) || typeof v.id !== "string" || !v.id || v.id.length > 80 || !isNum(v.placedAt)) return false;
  if (!Array.isArray(v.stakes) || v.stakes.length > 60 || !v.stakes.every(validStake)) return false;
  if (v.hash !== undefined && typeof v.hash !== "string") return false;
  if (!optNum(v.expiresAt) || !optNum(v.resultAt)) return false;
  if (v.hand !== undefined && !validHand(v.hand)) return false;
  if (v.returned !== undefined && v.returned !== null && !(isInt(v.returned) && v.returned >= 0)) return false;
  return guestStaked(v as GuestRound) <= cfg.maxPoints;
}

/** the stored session, or null for anything missing, unreadable, malformed or from another version */
export function parseGuest(raw: string | null | undefined, cfg: GuestTrialConfig = GUEST_TRIAL): GuestSession | null {
  if (typeof raw !== "string" || !raw || raw.length > 20_000) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(v) || v.v !== cfg.version) return null;
  if (typeof v.name !== "string" || guestNameError(v.name, cfg) !== null) return null;
  if (!isNum(v.startedAt) || !isInt(v.balance) || v.balance < 0 || v.balance > cfg.maxPoints || !isInt(v.played) || v.played < 0) return null;
  if (!optNum(v.lockedAt)) return null;
  if (v.round !== undefined && !validRound(v.round, cfg)) return null;
  if (v.last !== undefined && !validRound(v.last, cfg)) return null;
  const s: GuestSession = { v: v.v, name: cleanGuestName(v.name), startedAt: v.startedAt, balance: v.balance, played: v.played };
  if (v.round !== undefined) s.round = v.round as GuestRound;
  if (v.last !== undefined) s.last = v.last as GuestRound;
  if (v.lockedAt !== undefined) s.lockedAt = v.lockedAt as number;
  return s;
}

export const serializeGuest = (s: GuestSession): string => JSON.stringify(s);

export type StorageLike = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

const NO_STORAGE = "this browser won't keep a guest try (its storage is off or full), so it can't start. sign in to play.";

/**
 * The session in storage, for useSyncExternalStore: `get` returns the same object until the stored
 * text changes; `update` re-reads storage, applies one step and writes it back (a step that can't
 * be written is refused: an unrecorded stake would make the try endless). `storage` events keep
 * other tabs in step.
 */
export function createGuestStore(getStorage: () => StorageLike | null, cfg: GuestTrialConfig = GUEST_TRIAL) {
  const listeners = new Set<() => void>();
  let lastRaw: string | null | undefined;
  let last: GuestSession | null = null;
  let avail: boolean | null = null;
  const storage = (): StorageLike | null => {
    try {
      return getStorage();
    } catch {
      return null;
    }
  };
  const readRaw = (st: StorageLike | null): string | null => {
    try {
      return st?.getItem(cfg.storageKey) ?? null;
    } catch {
      return null;
    }
  };
  const notify = () => {
    for (const l of [...listeners]) l();
  };

  const get = (): GuestSession | null => {
    if (!cfg.enabled) return null;
    const raw = readRaw(storage());
    if (raw !== lastRaw) {
      lastRaw = raw;
      last = parseGuest(raw, cfg);
    }
    return last;
  };

  /** storage that takes a write (checked once): without it there's no trial to offer */
  const available = (): boolean => {
    if (avail !== null) return avail;
    const st = storage();
    if (!st) return false;
    try {
      const k = `${cfg.storageKey}:probe`;
      st.setItem(k, "1");
      const back = st.getItem(k);
      st.removeItem(k);
      avail = back === "1";
    } catch {
      avail = false;
    }
    return avail;
  };

  const update = (step: (s: GuestSession | null) => GuestStep): GuestStep => {
    if (!cfg.enabled) return no("guest play is off right now. sign in to play.");
    const st = storage();
    if (!st) return no(NO_STORAGE);
    let raw: string | null;
    try {
      raw = st.getItem(cfg.storageKey);
    } catch {
      return no(NO_STORAGE);
    }
    const r = step(parseGuest(raw, cfg));
    if (!r.ok) return r;
    const out = serializeGuest(r.session);
    if (out !== raw) {
      try {
        st.setItem(cfg.storageKey, out);
      } catch {
        return no(NO_STORAGE);
      }
      notify();
    }
    return r;
  };

  const subscribe = (cb: () => void) => {
    listeners.add(cb);
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === cfg.storageKey) cb();
    };
    if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(cb);
      if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
    };
  };

  return { get, update, available, subscribe, config: cfg };
}

export type GuestStore = ReturnType<typeof createGuestStore>;

/** the browser's guest session (no storage on the server: always none there) */
export const guestStore: GuestStore = createGuestStore(() => (typeof window === "undefined" ? null : window.localStorage));
