import { requireAdmin } from "@/lib/points/admin";
import { assertSameOrigin, handle, HttpError, ok, readJson } from "@/lib/points/http";
import { defaults, flush, saveUsageConfig, usage } from "@/lib/server/usage";
import { budget, monthOf, type GamesMode, type UsageConfig } from "@/lib/server/budget";
import { isStorageLimit } from "@/lib/points/store";
import { mirrorRedis } from "@/lib/server/redis";
import { busiest } from "@/lib/server/playlimit";

export const dynamic = "force-dynamic";

async function view() {
  const now = Date.now();
  const mirror = mirrorRedis() !== null;
  try {
    const [u, players] = await Promise.all([usage({ fresh: true }), busiest()]);
    return { ...u, players, mirror, now };
  } catch (e) {
    if (!isStorageLimit(e)) throw e;
    // the database refuses even this read: the one figure we know is that the limit is used up
    const cfg = defaults();
    const b = budget([], cfg, now);
    return { days: [], players: [], cfg, budget: { ...b, used: b.limit!, remaining: 0, daysOfRunway: 0, gamesResting: true, why: "reserve" as const, level: "over" as const }, mirror, now, stopped: true };
  }
}

/** The database's budget (by the month, or by the day on Cloudflare): used, today's share, by area and day, and the games guard. */
export const GET = handle(async () => {
  await requireAdmin();
  await flush().catch(() => {});
  return ok(await view());
});

/**
 * POST { limit?: number | null, games?: "auto" | "open" | "closed", rounds?: number, used?: number }
 *   limit  commands the plan allows a month, or a day on Cloudflare (null: no cap)
 *   games  auto = rest when the day's share is used; open / closed = by hand
 *   rounds how many rounds one wallet may start a day
 *   used   the month's figure as Upstash shows it: the meter counts on from there
 */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireAdmin();
  const b = await readJson<{ limit?: number | null; games?: string; rounds?: number; used?: number }>(req);
  const patch: Partial<UsageConfig> = {};
  if (b.limit !== undefined) {
    if (b.limit !== null && (!Number.isSafeInteger(b.limit) || b.limit < 100_000 || b.limit > 1_000_000_000)) {
      throw new HttpError(400, "The limit must be a whole number from 100,000 to 1,000,000,000.");
    }
    patch.limit = b.limit;
  }
  if (b.games !== undefined) {
    if (!["auto", "open", "closed"].includes(b.games)) throw new HttpError(400, "Games must be auto, open or closed.");
    patch.games = b.games as GamesMode;
  }
  if (b.rounds !== undefined) {
    if (!Number.isSafeInteger(b.rounds) || b.rounds < 50 || b.rounds > 100_000) throw new HttpError(400, "Rounds a day must be a whole number from 50 to 100,000.");
    patch.rounds = b.rounds;
  }
  if (b.used !== undefined) {
    if (!Number.isSafeInteger(b.used) || b.used < 0 || b.used > 10_000_000_000) throw new HttpError(400, "Enter the number Upstash shows, digits only.");
    await flush().catch(() => {});
    const { days } = await usage({ fresh: true });
    const month = monthOf(Date.now());
    const metered = days.filter((d) => d.day.startsWith(month)).reduce((a, d) => a + d.total, 0);
    patch.calib = { month, used: b.used, metered, at: Date.now() };
  }
  if (!Object.keys(patch).length) throw new HttpError(400, "Nothing to change.");
  await saveUsageConfig(patch);
  console.log("[usage] settings changed by", s.address.toLowerCase(), JSON.stringify(patch));
  return ok(await view());
});
