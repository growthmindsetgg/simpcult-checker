import "server-only";
import { kv } from "@/lib/server/store";
import { cached } from "@/lib/points/memo";
import * as points from "../pointsAdapter";
import { toHex } from "../fair";
import { LIVE } from "./schedule";
import { liveArena, type LiveArena } from "./core";

/**
 * The live arena wired to Redis, SIMP Points and the slot secret. LIVE_ARENA_SECRET if set,
 * else SESSION_SECRET (already required in production); domain-separated by LIVE.tag, so it
 * reveals nothing about sessions. Rotating it mid-round is safe: bets placed against the old
 * commitment are refunded at settlement (see core.ts).
 */
function secret(): string {
  const s = process.env.LIVE_ARENA_SECRET || process.env.SESSION_SECRET;
  if (s) return s;
  if (process.env.NODE_ENV === "production") throw Object.assign(new Error("LIVE_ARENA_SECRET / SESSION_SECRET must be set"), { code: "storage-unconfigured" });
  return "dev-live-arena-secret-dev-live-arena-secret";
}

let key: Promise<CryptoKey> | null = null;
async function seed(slot: number): Promise<string> {
  const enc = new TextEncoder();
  key ??= crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", await key, enc.encode(`${LIVE.tag}:${slot}`));
  return toHex(new Uint8Array(sig));
}

declare global {
  var __simpLive: LiveArena | undefined;
}

export function live(): LiveArena {
  return (globalThis.__simpLive ??= liveArena({
    kv: kv(),
    points,
    seed,
    now: () => Date.now(),
    log: (m, ...r) => console.error(m, ...r),
  }));
}

/** the public view, shared by everyone on this instance for a few seconds (Redis budget) */
export const livePublic = (sweep: boolean) => cached(`live:public:${sweep ? 1 : 0}`, 3_000, () => live().publicState({ sweep }));
