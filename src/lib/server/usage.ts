import "server-only";
import { AREAS, DAILY_LIMIT, DEFAULT_CONFIG, budget, dayOf, monthOf, type Area, type Budget, type Day, type UsageConfig } from "./budget";

/**
 * The usage meter: counts what each database command costs, the way Upstash bills it, and keeps the
 * daily totals in the database itself so the admin page and the games guard can read them.
 *
 * Billing (upstash.com/docs/redis/overall/billing): one command = one; a Lua script = one, plus one
 * for every redis.call it runs; MULTI/EXEC = N + 2; PING, INFO and a few others are free. A script
 * registers its own cost (`scriptCost`), so a new script that forgets to is counted as one per
 * `redis.call` in its text (too many rather than too few).
 *
 * Counts are held in memory and written with one small pipeline (at most 3 HINCRBYs) once an
 * instance has FLUSH_AT of them or FLUSH_MS have passed, so metering costs a few percent. An
 * instance that is killed loses what it hadn't written (under FLUSH_AT): the admin page can be set to the figure
 * Upstash shows, and counts on from there.
 */
const FLUSH_AT = 50;
const FLUSH_MS = 5 * 60_000;
/** how long an instance trusts the totals it read */
const READ_MS = 5 * 60_000;
const FREE = new Set(["AUTH", "HELLO", "RESET", "PING", "SELECT", "QUIT", "INFO", "CONFIG", "COMMAND"]);

export const usageKey = (month: string) => `usage:${month}`;
export const USAGE_CFG = "usage:cfg";

type State = { pending: Map<string, number>; n: number; since: number; read: { at: number; value: Promise<{ days: Day[]; cfg: UsageConfig }> } | null; hooked: boolean; /** when the database last refused a command for its limit */ refusedAt?: number };
declare global {
  var __simpUsage: State | undefined;
}
const st = (): State => (globalThis.__simpUsage ??= { pending: new Map(), n: 0, since: Date.now(), read: null, hooked: false });

const scripts = new Map<string, (argv: string[], result: unknown) => number>();
/** register what one run of `lua` is billed (1 + the redis.calls it ran), from its arguments and answer */
export function scriptCost(lua: string, cost: (argv: string[], result: unknown) => number) {
  scripts.set(lua, cost);
}

export function billed(cmd: unknown[], result?: unknown): number {
  const op = String(cmd[0]).toUpperCase();
  if (FREE.has(op)) return 0;
  if (op !== "EVAL") return 1;
  const lua = String(cmd[1]);
  const nKeys = Number(cmd[2]);
  const known = scripts.get(lua);
  if (known) return known(cmd.slice(3 + nKeys).map(String), result);
  return 1 + (lua.match(/redis\.p?call\(/g)?.length ?? 0);
}

const GAME_KEY = /^\{?(slot|roulette|bj|live|arena|play):/;
/** which part of the site a command belongs to, from its first key (a game's ledger entry counts as games) */
export function areaOf(cmd: unknown[]): Area {
  const op = String(cmd[0]).toUpperCase();
  const key = String(op === "EVAL" ? cmd[3] : cmd[1] ?? "");
  if (GAME_KEY.test(key)) return "games";
  if (key.includes("{pts}")) return op === "EVAL" && cmd.some((a) => typeof a === "string" && a.includes('"reason":"game:')) ? "games" : "points";
  return "other";
}

/** count one answered command (called by the client in redis.ts) */
export function record(cmd: unknown[], result?: unknown, now = Date.now()) {
  const n = billed(cmd, result);
  if (!n) return;
  const s = st();
  if (!s.n) s.since = now;
  const field = `${dayOf(now)}:${areaOf(cmd)}`;
  s.pending.set(field, (s.pending.get(field) ?? 0) + n);
  s.n += n;
  if (!s.hooked) {
    s.hooked = true;
    // the platform asks an instance to stop before it goes: write what's left
    process.once?.("SIGTERM", () => void flush().catch(() => {}));
  }
}

/** something to write: enough counted, or counted long enough ago */
export function due(now = Date.now()): boolean {
  const s = st();
  return s.n >= FLUSH_AT || (s.n > 0 && now - s.since >= FLUSH_MS);
}

type Pipe = { hincrby(k: string, f: string, by: number): unknown; hgetall(k: string): unknown; exec(): Promise<unknown[]> };
type Client = { pipeline(): Pipe; hset(k: string, v: Record<string, unknown>): Promise<unknown> };
async function client(): Promise<Client | null> {
  const { redis } = await import("./redis");
  return redis() as unknown as Client | null;
}

/** write the counts so far; on a failure they are put back for next time */
export async function flush(c?: Client | null): Promise<void> {
  const r = c === undefined ? await client() : c;
  const s = st();
  if (!r || !s.n) return;
  const batch = [...s.pending];
  s.pending = new Map();
  s.n = 0;
  try {
    const p = r.pipeline();
    for (const [field, n] of batch) p.hincrby(usageKey(field.slice(0, 7)), field, n);
    await p.exec();
    // this instance's own cached read doesn't know these yet: add them, so the budget never looks
    // emptier than it is until the next read (counting a few twice only errs on the safe side)
    if (s.read) {
      s.read.value = s.read.value.then(({ days, cfg }) => {
        const f = new Map(days.flatMap((d) => AREAS.map((a) => [`${d.day}:${a}`, d[a]] as [string, number])));
        for (const [k, n] of batch) f.set(k, (f.get(k) ?? 0) + n);
        return { days: daysFrom(Object.fromEntries(f)), cfg };
      });
      s.read.value.catch(() => {});
    }
  } catch (e) {
    for (const [f, n] of batch) {
      s.pending.set(f, (s.pending.get(f) ?? 0) + n);
      s.n += n;
    }
    throw e;
  }
}

export function daysFrom(h: Record<string, unknown> | null): Day[] {
  const by = new Map<string, Day>();
  for (const [f, v] of Object.entries(h ?? {})) {
    const day = f.slice(0, 10);
    const area = f.slice(11) as Area;
    if (!/^\d{4}-\d\d-\d\d$/.test(day) || !AREAS.includes(area)) continue;
    const d = by.get(day) ?? { day, games: 0, points: 0, other: 0, total: 0 };
    d[area] += Number(v) || 0;
    d.total += Number(v) || 0;
    by.set(day, d);
  }
  return [...by.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** the live store is our own on Cloudflare (redis.ts), whose free plan counts by the day */
const daily = () => !!process.env.POINTS_DB_URL && !!process.env.POINTS_DB_TOKEN;
export const defaults = (): UsageConfig => (daily() ? { ...DEFAULT_CONFIG, per: "day", limit: DAILY_LIMIT } : DEFAULT_CONFIG);
/** a limit set for one kind of plan means nothing on the other, so each has its own field */
const limitField = () => (daily() ? "limitDay" : "limit");

function configFrom(h: Record<string, unknown> | null): UsageConfig {
  const base = defaults();
  if (!h) return base;
  const set = h[limitField()];
  const limit = set === "none" ? null : Number(set);
  const calib = typeof h.calib === "string" ? (JSON.parse(h.calib) as UsageConfig["calib"]) : ((h.calib as UsageConfig["calib"]) ?? null);
  return {
    ...base,
    limit: limit === null || (Number.isFinite(limit) && limit > 0) ? limit : base.limit,
    copy: typeof h.copy === "string" ? (JSON.parse(h.copy) as UsageConfig["copy"]) : ((h.copy as UsageConfig["copy"]) ?? null),
    games: h.games === "open" || h.games === "closed" ? h.games : "auto",
    calib,
    rounds: Number(h.rounds) >= 1 ? Math.floor(Number(h.rounds)) : base.rounds,
  };
}

async function readTotals(now: number, c?: Client | null): Promise<{ days: Day[]; cfg: UsageConfig }> {
  const r = c === undefined ? await client() : c;
  if (!r) return { days: [], cfg: defaults() };
  const p = r.pipeline();
  p.hgetall(usageKey(monthOf(now)));
  p.hgetall(USAGE_CFG);
  const [h, cfg] = (await p.exec()) as (Record<string, unknown> | null)[];
  return { days: daysFrom(h), cfg: configFrom(cfg) };
}

/** this month's totals and today's budget: two commands, at most every READ_MS on one instance */
export async function usage(opts: { fresh?: boolean; now?: number; client?: Client | null } = {}): Promise<{ days: Day[]; cfg: UsageConfig; budget: Budget }> {
  const now = opts.now ?? Date.now();
  const s = st();
  if (opts.fresh || !s.read || now - s.read.at >= READ_MS) {
    const value = readTotals(now, opts.client);
    const mine = { at: now, value };
    s.read = mine;
    value.catch(() => {
      if (s.read === mine) s.read = null;
    });
  }
  const { days, cfg } = await s.read.value;
  // plus what this instance hasn't written yet
  const fields = new Map(days.flatMap((d) => AREAS.map((a) => [`${d.day}:${a}`, d[a]] as [string, number])));
  for (const [f, n] of s.pending) fields.set(f, (fields.get(f) ?? 0) + n);
  const live = daysFrom(Object.fromEntries(fields));
  return { days: live, cfg, budget: budget(live, cfg, now) };
}

export async function saveUsageConfig(patch: Partial<UsageConfig>, c?: Client | null): Promise<void> {
  const r = c === undefined ? await client() : c;
  if (!r) return;
  const v: Record<string, unknown> = {};
  if (patch.limit !== undefined) v[limitField()] = patch.limit === null ? "none" : patch.limit;
  if (patch.games) v.games = patch.games;
  if (patch.rounds !== undefined) v.rounds = patch.rounds;
  if (patch.calib !== undefined) v.calib = JSON.stringify(patch.calib);
  if (patch.copy !== undefined) v.copy = JSON.stringify(patch.copy);
  if (Object.keys(v).length) await r.hset(USAGE_CFG, v);
  st().read = null;
}

/** Upstash's own words, which cloudflare/points-db repeats; 1027 is Cloudflare refusing before our worker runs */
const LIMIT_ERROR = /max requests limit exceeded|error code: 1027/i;
/** the database refused for its plan's limit (every request will be, until it resets or is raised) */
export const isLimitError = (e: unknown) => e instanceof Error && LIMIT_ERROR.test(e.message);
/** how long one refusal keeps the games paused before the database is asked again */
const REFUSED_MS = 15_000;

/** called by the client in redis.ts with every failed request: remembers a refusal for the plan's limit */
export function noteFailure(e: unknown, now = Date.now()) {
  if (!isLimitError(e)) return;
  const s = st();
  s.refusedAt = now;
  s.read = null; // what we thought was left is wrong
}

/**
 * May a new game round start? The games rest once today's share of the monthly budget is used
 * (budget.ts), and pause while the database refuses everything (a meter that started late, or a
 * limit set too high). Any other failure counts as yes: the route behind answers for itself.
 */
export async function gamesResting(now = Date.now(), c?: Client | null): Promise<Budget | null> {
  const paused = (): Budget => ({ ...budget([], defaults(), now), gamesResting: true, why: "paused" });
  const at = st().refusedAt;
  if (at !== undefined && now - at < REFUSED_MS) return paused();
  try {
    const { budget: b } = await usage({ now, client: c });
    return b.gamesResting ? b : null;
  } catch (e) {
    return isLimitError(e) ? paused() : null;
  }
}
