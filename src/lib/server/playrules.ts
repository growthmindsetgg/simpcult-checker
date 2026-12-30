/**
 * Fair play: how many game rounds one wallet may start, and how fast. The pure rules (no I/O, safe on
 * client and server); src/lib/server/playlimit.ts keeps the counts and src/proxy.ts asks before a round.
 *
 * Why (docs/slot-spin-audit.md): two wallets started up to 3,829 rounds in a day and used most of the
 * database's plan.
 *  - The slot: `spins` an hour and a day (the owner's rule, 22 December 2026). On top of that (30
 *    December 2026) a wallet with a staked r3tard, skrumpey or 10k Squad NFT gets `spins.extra` more a
 *    day and no hourly limit, and bought spins (spinbank.ts) are used once the free ones run out, up to
 *    `spins.extra` a day. Nobody goes past `spins.most` a day.
 *  - The other solo tables: `daily` rounds a day and a slower pace late in a session.
 *  - Live arena rounds: no limit per wallet; their own clock sets the pace.
 *
 * On purpose there is no "this looks like a bot" verdict: in the real data an ordinary player's long
 * session was as even as the heaviest ones. Only amount and pace count, the same for everyone.
 */
export const PLAY = {
  /** slot spins a wallet may start in a clock hour, and in a UTC day */
  spins: { hour: 10, day: 50, extra: 40, most: 90 },
  /** rounds a wallet may start in a UTC day at the other solo tables together (the admin page can change it) */
  daily: 500,
  /** a pause this long starts a new session */
  restMs: 120_000,
  /** rounds into one session → the least time between two rounds from there on */
  slow: [
    { after: 150, gapMs: 4_000 },
    { after: 300, gapMs: 6_000 },
  ],
  /** once this part of the games' share of the day is used, … */
  busyShare: 0.7,
  /** … a wallet that already started this many rounds today leaves the rest to the others */
  busyDaily: 100,
} as const;

/** the least time before the next round, this far into a session */
export function gapFor(run: number): number {
  let gap = 0;
  for (const s of PLAY.slow) if (run >= s.after) gap = s.gapMs;
  return gap;
}

/** may the `n`-th round of the day start? null = yes */
export function dayRefusal(n: number, daily: number, usedShare: number): "daily" | "busy" | null {
  if (n > daily) return "daily";
  if (n > PLAY.busyDaily && usedShare >= PLAY.busyShare) return "busy";
  return null;
}

/** what the player reads */
export function playMessage(why: "daily" | "busy", daily: number): string {
  return why === "daily"
    ? `You’ve played all ${daily.toLocaleString("en-US")} rounds for today. New ones start at 00:00 UTC. Your points are safe.`
    : "It’s a busy day, so the last rounds go to people who haven’t played much yet. Yours start again at 00:00 UTC. Your points are safe.";
}
/** the same for the slot; `waitMs` until spins come back */
export function spinMessage(why: "hour" | "day" | "most", waitMs: number): string {
  const live = "Live fights and races have no limit.";
  if (why === "most") return `You’ve used all ${PLAY.spins.most} spins a wallet can have in a day. New ones start at 00:00 UTC. ${live}`;
  if (why === "day") return `You’ve used today’s ${PLAY.spins.day} spins. New ones start at 00:00 UTC. ${live}`;
  const min = Math.max(1, Math.ceil(waitMs / 60_000));
  return `You’ve used this hour’s ${PLAY.spins.hour} spins. The next ones come in ${min} minute${min === 1 ? "" : "s"}. ${live}`;
}
export const SLOW_MESSAGE = "You’ve been at it for a while, so the machine takes a few seconds between rounds.";
