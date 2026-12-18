/**
 * Test harness for server modules (not a test itself: `npm test` only runs *.test.ts).
 *
 *  - Import this file first and load the modules under test with `await import(...)` afterwards,
 *    so they share the stores set up here (scripts/test-hooks.mjs resolves `next/*` and `@/`).
 *  - `freshStores()` puts new in-memory stores behind `kv()` and the points `store()`, with a
 *    command counter and a switch that makes positive points transfers (credits) throw, the way a
 *    Redis timeout would.
 */
const { MemoryKV } = await import("../store");
const { MemoryStore } = await import("../../points/store");

type ApplyArgs = Parameters<InstanceType<typeof MemoryStore>["apply"]>[0];

export class CountingKV extends MemoryKV {
  calls: Record<string, number> = {};
}
for (const m of ["get", "set", "del", "take", "setnx", "incr", "keys", "hsetnx", "hset", "hget", "hgetall", "hdel", "expire"] as const) {
  const base = (MemoryKV.prototype as unknown as Record<string, (...a: unknown[]) => unknown>)[m];
  (CountingKV.prototype as unknown as Record<string, (...a: unknown[]) => unknown>)[m] = function (this: CountingKV, ...a: unknown[]) {
    this.calls[m] = (this.calls[m] ?? 0) + 1;
    return base.apply(this, a);
  };
}

export class FlakyStore extends MemoryStore {
  /** credits (positive deltas) left to refuse */
  failCredits = 0;
  /** "timeout": the call throws, as a Redis outage would; "refused": the ledger refuses it (a PointsError) */
  failWith: "timeout" | "refused" = "timeout";
  applies = 0;
  async apply(a: ApplyArgs) {
    this.applies++;
    if (a.delta > 0 && this.failCredits > 0) {
      this.failCredits--;
      if (this.failWith === "refused") return { status: "pool_exhausted" as const, balance: 0 };
      throw new Error("simulated redis timeout");
    }
    return super.apply(a);
  }
}

export function freshStores() {
  const kv = new CountingKV();
  const pts = new FlakyStore();
  globalThis.__simpKV = kv;
  globalThis.__simpPointsStore = pts;
  return { kv, pts, total: () => Object.values(kv.calls).reduce((a, b) => a + b, 0) };
}

/** a fresh lowercase test wallet */
export const wallet = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
