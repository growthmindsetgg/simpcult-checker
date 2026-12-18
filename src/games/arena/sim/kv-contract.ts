/**
 * KV contract (see ../live/kvContract.ts): the in-memory store against itself (sanity) and, when
 * Upstash credentials are in the environment, Upstash against the in-memory store.
 *
 *   node src/games/arena/sim/run.mjs --kv
 *
 * Production's credentials are marked sensitive on Vercel (they can't be pulled to a laptop), so
 * production is checked on the server instead: GET /api/games/arena/live/selfcheck after a deploy.
 */
import { Redis } from "@upstash/redis";
import { MemoryKV, UpstashKV } from "../../../lib/server/store";
import { kvContract } from "../live/kvContract";

const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const url = process.env.SIMPDB_KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.SIMPDB_KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const usable = !!url && !!token && url.startsWith("https://");
const real = usable ? new UpstashKV(new Redis({ url: url!, token: token! })) : new MemoryKV();
const r = await kvContract(real, new MemoryKV(), `selftest:kv:${id}:`);
for (const s of r.steps) console.log(`${s.ok ? "✓" : "✗"} ${s.name}${s.ok ? "" : `\n    got:  ${s.got}\n    want: ${s.want}`}`);
console.log(`\n${usable ? "Upstash" : "in-memory store (no usable Upstash credentials in env)"}: ${r.ok ? "all steps match" : "FAILED"}`);
process.exit(r.ok ? 0 : 1);
