import "server-only";
import { after } from "next/server";
import { Redis } from "@upstash/redis";
import { due, flush, noteFailure, record } from "./usage";

/**
 * The one Redis client. `kv()` and the points `store()` both use it, so every command the site
 * sends passes through the usage meter (usage.ts).
 *
 * The first of these that is set is the live store: POINTS_DB_* (our own on Cloudflare's free plan,
 * cloudflare/points-db, which speaks Upstash's REST protocol), the Vercel-managed SIMPDB_*, the older
 * manual UPSTASH_*. The next one set is only the mirror (mirror.ts): never the live store.
 *
 * Each is an address and a token. Taking both away is how to go back to the next one; with only one
 * of the two left, that database counts as not set, and no older one quietly takes its place.
 */
const SETTINGS = [
  ["POINTS_DB_URL", "POINTS_DB_TOKEN"],
  ["SIMPDB_KV_REST_API_URL", "SIMPDB_KV_REST_API_TOKEN"],
  ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"],
] as const;

/** a yes in the site's settings: 1, true, yes or on */
export const switchedOn = (v: string | undefined) => /^(1|true|yes|on)$/i.test(v?.trim() ?? "");

type Db = { url: string; token: string };
let told = false;

/** the databases there are, the live one first */
function connected(): Db[] {
  const set = SETTINGS.filter(([url, token]) => process.env[url] || process.env[token]);
  const half = set.filter(([url, token]) => !process.env[url] || !process.env[token]);
  const noLive = half.length > 0 && half[0] === set[0];
  if (half.length && !told) {
    told = true;
    const missing = half.map(([url, token]) => (process.env[url] ? token : url)).join(", ");
    console.error(`[db] half a database setting: ${missing} is missing. ${noLive ? "The site has no database until it is set (or its other half is removed)." : "That database is not used."}`);
  }
  if (noLive) return [];
  return set.filter((s) => !half.includes(s)).map(([url, token]) => ({ url: process.env[url]!, token: process.env[token]! }));
}

declare global {
  var __simpRedis: Redis | undefined;
}

/** after the response when there is one, else right away; a failure keeps the counts for next time */
function writeUsage() {
  const run = () => flush().catch(() => {});
  try {
    after(run);
  } catch {
    void run();
  }
}

type Req = { path?: string[]; body?: unknown };

/** the commands in one request: a pipeline's body is a list of them, a single command is one */
export function commandsOf(req: Req): unknown[][] {
  const b = req.body;
  if (!Array.isArray(b) || !b.length) return [];
  return Array.isArray(b[0]) ? (b as unknown[][]) : [b as unknown[]];
}

/** a preview copy of the site may be connected to the real database: it looks, and changes nothing */
export const onlyReads = () => process.env.VERCEL_ENV === "preview" && process.env.PREVIEW_WRITES !== "1";
const READS = new Set(["GET", "MGET", "HGET", "HGETALL", "HMGET", "LRANGE", "SISMEMBER", "SMEMBERS", "ZCARD", "ZMSCORE", "ZRANGE", "ZREVRANK", "ZSCORE", "SCAN"]);
/** the limits' own counters (ratelimit.ts) and the marks of used sign-in codes (nonce.ts) say nothing about anybody's points */
const changes = (c: unknown[]) => !READS.has(String(c[0]).toUpperCase()) && !/^(rlk?|nonce):/.test(String(c[1]));

/** the client's error text repeats the whole command after the database's own words: only those are kept */
function inShort(e: unknown): unknown {
  if (!(e instanceof Error)) return e;
  const whole = e.message;
  const at = whole.indexOf(", command was:");
  if (at < 0) return e;
  e.message = whole.slice(0, at);
  e.stack = e.stack?.replace(whole, () => e.message);
  return e;
}

/** what holds for every database, the mirror too */
function careful(r: Redis): Redis {
  r.use(async (req, next) => {
    // the routes turn this code into "points are paused" (503)
    if (onlyReads() && commandsOf(req as Req).some(changes)) throw Object.assign(new Error("a preview doesn't write to the database"), { code: "storage-unconfigured" });
    return next(req).catch((e: unknown) => {
      throw inShort(e);
    });
  });
  return r;
}

/** the live store's client, or null when no credentials are set */
export function redis(): Redis | null {
  if (globalThis.__simpRedis) return globalThis.__simpRedis;
  const [live] = connected();
  if (!live) return null;
  const r = careful(new Redis(live));
  r.use(async (req, next) => {
    // moving house (scripts/points-db-setup.mjs --live): nothing may change while it is copied. The
    // site then behaves as it does when the database refuses everything
    if (switchedOn(process.env.POINTS_PAUSED)) throw new Error("ERR max requests limit exceeded: paused by the owner");
    const res = await next(req).catch((e: unknown) => {
      noteFailure(e);
      throw e;
    });
    // counted only once it was answered: a refused command isn't billed
    const cmds = commandsOf(req as Req);
    const out = (res as { result?: unknown })?.result;
    const many = Array.isArray((req as Req).body) && Array.isArray(((req as Req).body as unknown[])[0]);
    cmds.forEach((c, i) => record(c, many ? (res as unknown as { result?: unknown }[])?.[i]?.result : out));
    if (due() && !onlyReads()) writeUsage();
    return res;
  });
  globalThis.__simpRedis = r;
  return r;
}

/** the next database after the live one, if there is one: where the daily copy goes */
export function mirrorRedis(): Redis | null {
  const [live, ...rest] = connected();
  const next = rest.find((d) => d.url !== live.url);
  return next ? careful(new Redis({ ...next, retry: false })) : null;
}
