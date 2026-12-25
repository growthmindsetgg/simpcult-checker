import "server-only";
import { BUCKETS, seasonAt, type BucketId } from "./config";
import { K } from "./keys";
import { store } from "./store";
import { credit, debit, emit, getBalance, normAddr, revokeEmission } from "./ledger";
import { HttpError } from "./http";

/**
 * Admin forfeit (2026-12-15, the user's rule: a wrong Telegram username, or
 * one that isn't in the Simp Cult group, forfeits ALL of the wallet's points).
 *
 * Forfeit takes the wallet's balance to zero:
 *   1. this season's earned points go back to their pools (revokeEmission),
 *      so they leave the leaderboard and the season-end basis, and the
 *      unspent budget goes to everyone else;
 *   2. whatever balance is left (game wins, past seasons) goes to the house.
 * While forfeited the wallet earns nothing from activity, isn't on the boards,
 * gets no season-end share and can't place on the weekly game board.
 * Idempotent (one open record per wallet), logged, and revocable: restore
 * pays every part back with refIds tied to the record.
 */

export type ForfeitRecord = {
  id: string;
  address: string;
  at: number;
  by: string;
  note: string;
  season: number;
  revoked: [BucketId, number][];
  house: number;
  restoredAt?: number;
  restoredBy?: string;
};

export async function forfeitRecord(address: string): Promise<ForfeitRecord | null> {
  return store().get<ForfeitRecord>(K.forfeit(normAddr(address)));
}

/** the same as forfeitedSet, but a database error is thrown: for whatever pays or fixes a record */
export async function forfeitedOrThrow(): Promise<Set<string>> {
  return new Set(await store().smembers(K.forfeitSet()));
}

/** the set of wallets currently forfeited (small: admin-made); empty when it can't be read, so only for what is shown */
export async function forfeitedSet(): Promise<Set<string>> {
  try {
    return await forfeitedOrThrow();
  } catch {
    return new Set();
  }
}

export async function isForfeitedOrThrow(address: string): Promise<boolean> {
  return store().sismember(K.forfeitSet(), normAddr(address));
}

export async function forfeitWallet(address: string, by: string, note: string): Promise<ForfeitRecord> {
  const a = normAddr(address);
  const prev = await forfeitRecord(a);
  if (prev && !prev.restoredAt) return prev;
  const season = seasonAt();
  const id = `ff-${Date.now().toString(36)}`;
  // mark first, so no payout lands while we take the balance back
  await store().saddEach(K.forfeitSet(), [a]);
  const revoked: [BucketId, number][] = [];
  if (season >= 1) {
    for (const b of BUCKETS) {
      const earned = (await store().zscore(K.lbBucket(season, b), a)) ?? 0;
      const take = Math.min(earned, await getBalance(a));
      if (take <= 0) continue;
      await revokeEmission(b, a, take, "admin:forfeit", `forfeit:${id}:${b}`, { by, note, season }, season);
      revoked.push([b, take]);
    }
  }
  const house = await getBalance(a);
  if (house > 0) await debit(a, house, "admin:forfeit", `forfeit:${id}:house`);
  const rec: ForfeitRecord = { id, address: a, at: Date.now(), by, note, season, revoked, house };
  await store().set(K.forfeit(a), rec);
  await store().lpush(K.forfeitLog(), { ...rec, action: "forfeit" }, 500);
  return rec;
}

export async function restoreWallet(address: string, by: string): Promise<ForfeitRecord> {
  const a = normAddr(address);
  const rec = await forfeitRecord(a);
  if (!rec) throw new HttpError(404, "this wallet has no forfeit to restore", "no_forfeit");
  if (rec.restoredAt) return rec;
  for (const [b, amt] of rec.revoked) {
    // back into the season it was taken from while that season runs; otherwise the current one
    await emit(b, a, amt, "admin:restore", `restore:${rec.id}:${b}`, { by, forfeit: rec.id });
  }
  if (rec.house > 0) await credit(a, rec.house, "admin:restore", `restore:${rec.id}:house`);
  await store().sremEach(K.forfeitSet(), [a]);
  const done: ForfeitRecord = { ...rec, restoredAt: Date.now(), restoredBy: by };
  await store().set(K.forfeit(a), done);
  await store().lpush(K.forfeitLog(), { ...done, action: "restore" }, 500);
  return done;
}

export async function forfeitLog(limit = 50): Promise<unknown[]> {
  return store().lrange(K.forfeitLog(), 0, limit - 1);
}
