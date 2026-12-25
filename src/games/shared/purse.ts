/**
 * Points and sPoints on the game screens (docs/v0.9/spoints.md). A stake comes from one of the two,
 * and the player says which: nothing here ever switches a stake to the other balance by itself.
 *
 * The choice is one per browser (every game shows the same), kept in localStorage.
 */
export type Purse = { balance: number; sPoints: number };
export type PayWith = "points" | "spoints";

type Answer = { balance: number | null; sPoints?: number | null };

export const NO_PURSE: Purse = { balance: 0, sPoints: 0 };

/** what a game's /state answered, as both balances */
export const purseOf = (d: { balance: number; sPoints?: number | null }): Purse => ({ balance: d.balance, sPoints: d.sPoints ?? 0 });

/** the balance a stake would come from */
export const amountIn = (p: Purse, sp: boolean): number => (sp ? p.sPoints : p.balance);

/** the balances with `cost` off the one it's paid from (never under zero on screen) */
export const spent = (p: Purse, cost: number, sp: boolean): Purse =>
  sp ? { ...p, sPoints: Math.max(0, p.sPoints - cost) } : { ...p, balance: Math.max(0, p.balance - cost) };

/** a round's answer: each balance it carries replaces ours, one it leaves out stays */
export const answered = (p: Purse, got: Answer): Purse => ({ balance: got.balance ?? p.balance, sPoints: got.sPoints ?? p.sPoints });

/**
 * The live room's answers can leave a balance out (it couldn't be read): then `delta` moves the one
 * the bet is on, here.
 */
export function moved<T extends { balance: number; sPoints?: number }>(m: T, got: Answer, sp: boolean, delta: number): T {
  const balance = got.balance ?? (sp ? m.balance : Math.max(0, m.balance + delta));
  const sPoints = got.sPoints ?? (sp ? Math.max(0, (m.sPoints ?? 0) + delta) : m.sPoints);
  return { ...m, balance, ...(sPoints === undefined ? {} : { sPoints }) };
}

/** what a set of stakes is counted in: "points", "sPoints", or both */
export function unitOf(stakes: readonly { sp?: boolean }[]): string {
  const sp = stakes.filter((b) => b.sp).length;
  return sp === 0 ? "points" : sp === stakes.length ? "sPoints" : "points and sPoints";
}

/** the end-of-round slip of an sPoints stake: what it paid in Points, or the sPoints it cost */
export type SpRound = { /** sPoints gone (a push hands them back) */ stake: number; /** Points paid */ win: number; /** sPoints left */ left: number };

/* ── the choice ── */

const KEY = "simp-pay-with";
let now: PayWith | null = null;
const listeners = new Set<() => void>();

function read(): PayWith {
  try {
    return window.localStorage.getItem(KEY) === "spoints" ? "spoints" : "points";
  } catch {
    return "points";
  }
}

export const payWith = {
  get: (): PayWith => (now ??= read()),
  set(next: PayWith) {
    if (payWith.get() === next) return;
    now = next;
    try {
      window.localStorage.setItem(KEY, next);
    } catch {}
    listeners.forEach((f) => f());
  },
  subscribe(f: () => void) {
    listeners.add(f);
    // another tab changed it
    const onStorage = (e: StorageEvent) => {
      if (e.key !== KEY && e.key !== null) return;
      now = read();
      f();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(f);
      window.removeEventListener("storage", onStorage);
    };
  },
};
