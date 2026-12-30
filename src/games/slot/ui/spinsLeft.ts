/** what's left of this wallet's spins, as the server counts them (lib/server/playlimit.ts); `waitMs`: until the next one, when it said so */
export type SpinsLeft = { hour: number; day: number; /** spins bought with MON, used when the free ones are gone */ extra?: number; waitMs?: number };

const HOUR_MS = 3_600_000;

/** spins that can be started right now, free or bought */
export const spinsNow = (left: SpinsLeft): number => Math.max(0, Math.min(left.hour, left.day)) || (left.extra ?? 0);

/** none left: how long until there are some again (the server's hours and days are UTC); 0 while there are */
export function spinsWait(left: SpinsLeft, now: number): number {
  if (spinsNow(left) > 0) return 0;
  const every = left.day <= 0 ? 24 * HOUR_MS : HOUR_MS;
  return left.waitMs ?? every - (now % every);
}
