import "server-only";
import { createHmac } from "node:crypto";
import { POINTS_CONFIG, seasonAt, seasonBounds } from "./config";
import { store } from "./store";
import { K } from "./keys";
import { SKIP_OWNERS, ownerMap } from "./chain";
import { HttpError } from "./http";
import { normAddr } from "./ledger";

/**
 * Random holding snapshots: `POINTS_CONFIG.holding.snapshots` (5) a season.
 *
 * Times: each one is HMAC-SHA256(secret, "simp-snapshot:<season>:<i>")
 * mapped uniformly onto [season start + 12h, season end − 26h], so nobody
 * without the server secret can know them, yet every server instance agrees
 * on them without storing anything. The window ends 26h before the season
 * so the daily cron always gets a chance to take the last one in time.
 * Secret: POINTS_SNAPSHOT_SECRET, else CRON_SECRET, else SESSION_SECRET (any
 * ≥16 chars). Production with none of them takes no snapshots (fails
 * closed, logged) rather than use a guessable schedule.
 *
 * Taking: a snapshot is taken by whichever comes first once its time has
 * passed — any points request (`after()` in the hot routes) or the daily
 * holding cron — under an NX lock, so it lands close to its random time
 * when the site has traffic. Each record logs the scheduled and actual
 * time and every token → owner. A wallet that has NFT-days this season but
 * holds no NFT at a snapshot goes into `holdOut`: no holding drop. An admin
 * can take a wallet off that list again (clearStrike, below).
 * When the chain can't name every owner, nothing is taken and nobody is
 * listed: the next request that finds the snapshot due tries again.
 * The API only ever reveals snapshots already taken, never upcoming times.
 */

const H = 3_600_000;
const START_PAD = 12 * H;
const END_PAD = 26 * H;

export type SnapshotRecord = {
  season: number;
  index: number;
  scheduledAt: number;
  takenAt: number;
  holders: number;
  tokens: number;
  /** wallets with NFT-days that held nothing at this snapshot */
  missing: string[];
  /** owner → tokenIds at the snapshot */
  owners: Record<string, number[]>;
};

let warned = false;

function snapshotSecret(): string | null {
  const s = process.env.POINTS_SNAPSHOT_SECRET || process.env.CRON_SECRET || process.env.SESSION_SECRET || "";
  if (s.length >= 16) {
    if (process.env.NODE_ENV === "production" && !process.env.POINTS_SNAPSHOT_SECRET) {
      // the times follow from the secret: when the one standing in is replaced, the times move
      if (!warned) console.warn("[points] POINTS_SNAPSHOT_SECRET isn't set: another secret stands in for the snapshot times");
      warned = true;
    }
    return s;
  }
  if (process.env.NODE_ENV === "production") {
    if (!warned) console.error("[points] no snapshot secret set (POINTS_SNAPSHOT_SECRET) — holding snapshots are off");
    warned = true;
    return null;
  }
  return "dev-only-snapshot-secret-not-for-production";
}

/** the season's snapshot times, ascending; null when no secret is configured */
export function snapshotSchedule(season: number): number[] | null {
  const secret = snapshotSecret();
  if (!secret || season < 1) return null;
  const { start, end } = seasonBounds(season);
  const lo = start + START_PAD;
  const span = end - END_PAD - lo;
  const out: number[] = [];
  for (let i = 0; i < POINTS_CONFIG.holding.snapshots; i++) {
    const h = createHmac("sha256", secret).update(`simp-snapshot:${season}:${i}`).digest();
    const frac = h.readUIntBE(0, 6) / 2 ** 48;
    out.push(Math.floor(lo + frac * span));
  }
  return out.sort((a, b) => a - b);
}

declare global {
  var __simpSnapCheckedAt: number | undefined;
}

/** per store: the snapshots this instance has seen taken ("season:due"), so they aren't read again */
const seenTaken = new WeakMap<object, string>();

/**
 * Take every snapshot whose time has passed and isn't taken yet. Cheap when
 * nothing is due (one counter read, at most every 20s per instance unless
 * `force`). Returns the snapshots it took.
 */
export async function maybeSnapshot(opts: { force?: boolean } = {}): Promise<SnapshotRecord[]> {
  const now = Date.now();
  if (!opts.force && globalThis.__simpSnapCheckedAt && now - globalThis.__simpSnapCheckedAt < 20_000) return [];
  globalThis.__simpSnapCheckedAt = now;
  const season = seasonAt(now);
  const sched = snapshotSchedule(season);
  if (!sched) return [];
  const due = sched.filter((t) => t <= now).length;
  if (due === 0) return [];
  const mark = `${season}:${due}`;
  if (!opts.force && seenTaken.get(store()) === mark) return [];
  if ((await store().num(K.snapCount(season))) >= due) {
    seenTaken.set(store(), mark);
    return [];
  }
  if (!(await store().set(K.snapLock(season), "1", { nx: true, ex: 60 }))) return [];
  try {
    const taken = await store().num(K.snapCount(season));
    if (taken >= due) return [];
    const map = await ownerMap({ fresh: true });
    const owners: Record<string, number[]> = {};
    let tokens = 0;
    for (const [o, ids] of Object.entries(map)) {
      if (SKIP_OWNERS.has(o) || ids.length === 0) continue;
      owners[o] = ids;
      tokens += ids.length;
    }
    const counted = await store().zrevrange(K.nftDays(season), 0, -1);
    const missing = counted.filter((r) => r.score > 0 && !owners[r.member]).map((r) => r.member);
    if (missing.length) await store().saddEach(K.holdOut(season), missing);
    const takenAt = Date.now();
    const out: SnapshotRecord[] = [];
    for (let i = taken; i < due; i++) {
      const rec: SnapshotRecord = {
        season,
        index: i + 1,
        scheduledAt: sched[i],
        takenAt,
        holders: Object.keys(owners).length,
        tokens,
        missing,
        owners,
      };
      await store().lpush(K.snaps(season), rec, POINTS_CONFIG.holding.snapshots * 2);
      out.push(rec);
    }
    await store().incrby(K.snapCount(season), due - taken);
    if (out.length) {
      console.info(`[points] season ${season} snapshot ${due}/${sched.length} taken: ${tokens} tokens, ${missing.length} missing`);
    }
    return out;
  } finally {
    await store().del(K.snapLock(season));
  }
}

/** taken snapshots, oldest first (owner maps stripped unless `full`) */
export async function takenSnapshots(season: number, full = false) {
  const rows = await store().lrange<SnapshotRecord>(K.snaps(season), 0, -1);
  return rows
    .reverse()
    .map((r) => (full ? r : { ...r, owners: undefined, missing: r.missing.length }));
}

export async function snapshotCount(season: number): Promise<{ taken: number; total: number }> {
  return { taken: await store().num(K.snapCount(Math.max(1, season))), total: POINTS_CONFIG.holding.snapshots };
}

/* ------------------------------- the struck list, by hand ------------------------------- */

export type StrikeChange = { action: "clear" | "undo_clear"; address: string; season: number; at: number; by: string };

export type Strike = {
  season: number;
  /** on the season's list now: it isn't counted as a holder and gets no holding drop */
  struck: boolean;
  /** the season is settled, so the list can't be changed any more */
  settled: boolean;
  /** the snapshots that didn't find an NFT in the wallet; `tokens` = how many NFTs that snapshot saw in all */
  missed: { index: number; takenAt: number; tokens: number }[];
  /** the last change by an admin */
  changed: StrikeChange | null;
};

const strikeLog = (season: number) => `${K.holdOut(season)}:log`;

/** what a season's snapshots say about a wallet */
export async function strikeOf(address: string, season: number): Promise<Strike> {
  const a = normAddr(address);
  const [struck, settlement, snaps, log] = await Promise.all([
    store().sismember(K.holdOut(season), a),
    store().get<unknown>(K.settle(season)),
    store().lrange<SnapshotRecord>(K.snaps(season), 0, -1),
    store().lrange<StrikeChange>(strikeLog(season), 0, -1),
  ]);
  return {
    season,
    struck,
    settled: !!settlement,
    missed: snaps
      .filter((r) => r.missing.includes(a))
      .map(({ index, takenAt, tokens }) => ({ index, takenAt, tokens }))
      .reverse(),
    changed: log.find((c) => c.address === a) ?? null,
  };
}

/** this season's strike record of a wallet, and last season's while that isn't settled yet */
export async function strikesOf(address: string): Promise<Strike[]> {
  const season = seasonAt();
  const rows = await Promise.all([season, season - 1].filter((n) => n >= 1).map((n) => strikeOf(address, n)));
  return rows.filter((r) => r.season === season || !r.settled);
}

/**
 * An admin takes a wallet off a season's struck list, or puts one back that an admin took off. Its
 * NFT-days were never touched, so it counts as a holder again at once. A later snapshot that finds no
 * NFT in it lists it again.
 */
export async function changeStrike(action: StrikeChange["action"], address: string, by: string, season = seasonAt()): Promise<void> {
  const a = normAddr(address);
  const now = await strikeOf(a, season);
  if (now.settled) throw new HttpError(409, `season ${season} is already settled`, "season_frozen");
  if (action === "clear") {
    if (!now.struck) throw new HttpError(409, "that wallet isn't on the season's struck list", "not_struck");
    await store().sremEach(K.holdOut(season), [a]);
  } else {
    if (now.struck || now.changed?.action !== "clear") throw new HttpError(409, "there is no cleared strike to put back for that wallet", "none");
    await store().saddEach(K.holdOut(season), [a]);
  }
  console.log("[points] strike list", action, a, "season", season, "by", by);
  const change: StrikeChange = { action, address: a, season, at: Date.now(), by };
  await store().lpush(strikeLog(season), change, 500);
}
