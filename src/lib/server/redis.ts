import "server-only";
import { after } from "next/server";
import { Redis } from "@upstash/redis";
import { due, flush, noteFailure, record } from "./usage";

/**
 * The one Redis client. `kv()` and the points `store()` both use it, so every command the site
 * sends passes through the usage meter (usage.ts).
 *
 * The Vercel-managed store (SIMPDB_*, Production only) wins; UPSTASH_* is the older manual one. In
 * production that older database is only the mirror (mirror.ts): never the live store.
 */
const MAIN = () => ({ url: process.env.SIMPDB_KV_REST_API_URL, token: process.env.SIMPDB_KV_REST_API_TOKEN });
const OLD = () => ({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });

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
  const main = MAIN();
  const { url, token } = main.url && main.token ? main : OLD();
  if (!url || !token) return null;
  const r = new Redis({ url, token });
  r.use(async (req, next) => {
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

/** the second, older database, only when it isn't the live store: where the daily copy goes */
export function mirrorRedis(): Redis | null {
  const main = MAIN();
  const old = OLD();
  if (!main.url || !main.token || !old.url || !old.token || main.url === old.url) return null;
  return new Redis({ url: old.url, token: old.token, retry: false });
}
