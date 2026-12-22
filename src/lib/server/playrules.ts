/**
 * Fair play: how many game rounds one wallet may start, and how fast. The pure rules (no I/O, safe on
 * client and server); src/lib/server/playlimit.ts keeps the counts and src/proxy.ts asks before a round.
 *
 * Why (docs/slot-spin-audit.md): two wallets started up to 3,829 rounds in a day and used most of the
 * database's plan. Everyone else, on every day they played: 46 days, 361 rounds on the largest, 146 on
 * the next. The numbers sit above all of those, so an ordinary player never meets a refusal.
 *
 * On purpose there is no "this looks like a bot" verdict: in the real data an ordinary player's long
 * session was as even as the heaviest ones. Only amount and pace count, the same for everyone.
 */
export const PLAY = {
  /** rounds a wallet may start in a UTC day, all games together (the admin page can change it) */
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
export const SLOW_MESSAGE = "You’ve been at it for a while, so the machine takes a few seconds between rounds.";
