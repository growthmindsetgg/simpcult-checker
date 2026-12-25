import "server-only";
import { kv } from "@/lib/server/store";
import { cached } from "@/lib/points/memo";
import { publicNameInfo } from "@/lib/points/telegram";
import * as points from "../pointsAdapter";
import { toHex } from "../fair";
import { LIVE, type LiveGame } from "./schedule";
import { liveArena, type LiveArena } from "./core";

/**
 * The live arena wired to Redis, SIMP Points and the slot secret. LIVE_ARENA_SECRET if set,
 * else SESSION_SECRET (already required in production); domain-separated by LIVE.tag, so it
 * reveals nothing about sessions. Rotating it mid-round is safe: bets placed against the old
 * commitment are refunded at settlement (see core.ts).
 */
function secret(): string {
  const own = process.env.LIVE_ARENA_SECRET;
  // asked once per server (the key is kept): one line in the log, the rounds stay as they are
  if (process.env.NODE_ENV === "production") {
    if (own && own.length < 32) console.error("[live] LIVE_ARENA_SECRET IS TOO SHORT: it needs 32 characters or more. replace it in a quiet minute: open bets are refunded and rounds not shown yet are redrawn");
    else if (!own) console.warn("[live] LIVE_ARENA_SECRET is not set, SESSION_SECRET is used. a change refunds open bets and redraws rounds not shown yet");
  }
  const s = own || process.env.SESSION_SECRET;
  if (s) return s;
  if (process.env.NODE_ENV === "production") throw Object.assign(new Error("LIVE_ARENA_SECRET / SESSION_SECRET must be set"), { code: "storage-unconfigured" });
  return "dev-live-arena-secret-dev-live-arena-secret";
}

let key: Promise<CryptoKey> | null = null;
async function sealed(domain: string, game: LiveGame, slot: number): Promise<string> {
  const enc = new TextEncoder();
  if (!key) {
    const k = crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    // a failed import must not stay cached: the next round would fail the same way for good
    k.catch(() => {
      if (key === k) key = null;
    });
    key = k;
  }
  // a preview deployment never derives production's seeds, even if it shares the secret and runs a
  // different schedule (which would otherwise publish production's future rounds early)
  const env = process.env.VERCEL_ENV;
  const tag = env && env !== "production" ? `${domain}:${env}` : domain;
  const sig = await crypto.subtle.sign("HMAC", await key, enc.encode(`${tag}:${game}:${slot}`));
  return toHex(new Uint8Array(sig));
}
const seed = (game: LiveGame, slot: number) => sealed(LIVE.tag, game, slot);
/** the boosts' own seed: another domain of the same secret, so the fight's (public from the bell) says nothing about it */
const boostSeed = (game: LiveGame, slot: number) => sealed(LIVE.boostTag, game, slot);

declare global {
  var __simpLive: { make: typeof liveArena; arena: LiveArena } | undefined;
}

export function live(): LiveArena {
  // keyed by the module's own factory, so a dev hot reload of the live code never keeps an old instance
  if (globalThis.__simpLive?.make !== liveArena) {
    globalThis.__simpLive = {
      make: liveArena,
      arena: liveArena({
        kv: kv(),
        points,
        seed,
        boostSeed,
        // a round's bettors barely change between polls: one read a minute per set of them
        names: (addresses) => cached(`live:names:${addresses.join()}`, 60_000, () => publicNameInfo(addresses)),
        now: () => Date.now(),
        log: (m, ...r) => console.error(m, ...r),
      }),
    };
  }
  return globalThis.__simpLive.arena;
}

/** a game's public view, shared by everyone on this instance for a few seconds (Redis budget) */
export const livePublic = (game: LiveGame, sweep: boolean) => cached(`live:public:${game}:${sweep ? 1 : 0}`, 3_000, () => live().publicState(game, { sweep }));
