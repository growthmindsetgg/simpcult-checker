import { assertSameOrigin, handle, HttpError, ok, readJson, requireAdmin } from "@/lib/points/http";
import { flush, saveUsageConfig, usage } from "@/lib/server/usage";
import { monthOf, type GamesMode, type UsageConfig } from "@/lib/server/budget";
import { mirrorRedis } from "@/lib/server/redis";

export const dynamic = "force-dynamic";

async function view() {
  const u = await usage({ fresh: true });
  return { ...u, mirror: mirrorRedis() !== null, now: Date.now() };
}

/** The database's monthly budget: used, today's share, by area and day, and the games guard. */
export const GET = handle(async () => {
  await requireAdmin();
  await flush().catch(() => {});
  return ok(await view());
});

/**
 * POST { limit?: number | null, games?: "auto" | "open" | "closed", used?: number }
 *   limit  commands a month the plan allows (null: no cap)
 *   games  auto = rest when the day's share is used; open / closed = by hand
 *   used   the month's figure as Upstash shows it: the meter counts on from there
 */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireAdmin();
  const b = await readJson<{ limit?: number | null; games?: string; used?: number }>(req);
  const patch: Partial<UsageConfig> = {};
  if (b.limit !== undefined) {
    if (b.limit !== null && (!Number.isSafeInteger(b.limit) || b.limit < 100_000 || b.limit > 1_000_000_000)) {
      throw new HttpError(400, "The monthly limit must be a whole number from 100,000 to 1,000,000,000.");
    }
    patch.limit = b.limit;
  }
  if (b.games !== undefined) {
    if (!["auto", "open", "closed"].includes(b.games)) throw new HttpError(400, "Games must be auto, open or closed.");
    patch.games = b.games as GamesMode;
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
