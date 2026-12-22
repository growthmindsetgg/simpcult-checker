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
 */
const OURS = () => ({ url: process.env.POINTS_DB_URL, token: process.env.POINTS_DB_TOKEN });
const MAIN = () => ({ url: process.env.SIMPDB_KV_REST_API_URL, token: process.env.SIMPDB_KV_REST_API_TOKEN });
const OLD = () => ({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });

const connected = () => [OURS(), MAIN(), OLD()].filter((d): d is { url: string; token: string } => !!d.url && !!d.token);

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

/** the live store's client, or null when no credentials are set */
export function redis(): Redis | null {
  if (globalThis.__simpRedis) return globalThis.__simpRedis;
  const [live] = connected();
  if (!live) return null;
  const r = new Redis(live);
  r.use(async (req, next) => {
    // moving house (scripts/points-db-setup.mjs --live): nothing may change while it is copied. The
    // site then behaves as it does when the database refuses everything
    if (process.env.POINTS_PAUSED === "1") throw new Error("ERR max requests limit exceeded: paused by the owner");
    const res = await next(req).catch((e: unknown) => {
      noteFailure(e);
      throw e;
    });
    // counted only once it was answered: a refused command isn't billed
    const cmds = commandsOf(req as Req);
    const out = (res as { result?: unknown })?.result;
    const many = Array.isArray((req as Req).body) && Array.isArray(((req as Req).body as unknown[])[0]);
    cmds.forEach((c, i) => record(c, many ? (res as unknown as { result?: unknown }[])?.[i]?.result : out));
    if (due()) writeUsage();
    return res;
  });
  globalThis.__simpRedis = r;
  return r;
}

/** the next database after the live one, if there is one: where the daily copy goes */
export function mirrorRedis(): Redis | null {
  const [live, ...rest] = connected();
  const next = rest.find((d) => d.url !== live.url);
  return next ? new Redis({ ...next, retry: false }) : null;
}
