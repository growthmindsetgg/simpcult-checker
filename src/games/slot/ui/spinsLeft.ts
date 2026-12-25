/** what's left of this wallet's spins, as the server counts them (lib/server/playlimit.ts); `waitMs`: until the next one, when it said so */
export type SpinsLeft = { hour: number; day: number; waitMs?: number };

const HOUR_MS = 3_600_000;

/** none left: how long until there are some again (the server's hours and days are UTC); 0 while there are */
export function spinsWait(left: SpinsLeft, now: number): number {
  if (Math.min(left.hour, left.day) > 0) return 0;
  const every = left.day <= 0 ? 24 * HOUR_MS : HOUR_MS;
  return left.waitMs ?? every - (now % every);
}
