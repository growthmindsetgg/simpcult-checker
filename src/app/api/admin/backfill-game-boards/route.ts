import { createHash, timingSafeEqual } from "node:crypto";
import { Redis } from "@upstash/redis";
import { NextResponse } from "next/server";
import { POINTS_CONFIG, seasonAt } from "@/lib/points/config";
import { K } from "@/lib/points/keys";
import { liveRoundsPlayed, roundsPlayed } from "@/lib/points/rounds";
import { P } from "@/lib/points/store";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * ONE-OFF (after v0.5.1, removed again in v0.6): scripts/points-backfill-game-boards.mjs run inside the
 * production deployment, because the production store's credentials are marked Sensitive in Vercel
 * and can't be pulled to a laptop. Same logic, same keys, same Lua; see the script for the why.
 *
 *   POST ?mode=dry     reads only, returns the report (at most 5 a day)
 *   POST ?mode=apply   writes gnet:<s>, lbt:<s> and this week's game board, once (a 7-day lock)
 *
 * Needs the header x-admin-token whose SHA-256 is TOKEN_SHA256 (the token itself is never in the
 * repo). Never returns or logs the store's URL or token.
 */
const TOKEN_SHA256 = "228e4d90537cf916a6d21de4d1fe60a7349c9fb9d9ebb6c931367c637a0e29d0";

const SET_LUA = `
local bal = tonumber(redis.call('GET', KEYS[1]) or '0')
local lb = tonumber(redis.call('ZSCORE', KEYS[2], ARGV[1]) or '0')
local g = bal - lb - tonumber(ARGV[2])
if g ~= 0 then redis.call('ZADD', KEYS[3], g, ARGV[1]) else redis.call('ZREM', KEYS[3], ARGV[1]) end
local t = lb + g
if t ~= 0 then redis.call('ZADD', KEYS[4], t, ARGV[1]) else redis.call('ZREM', KEYS[4], ARGV[1]) end
return {g, t}
`;

type Entry = { ts: number; reason: string; amount: number; pool?: string | null; season?: number };

function authorized(req: Request): boolean {
  const got = req.headers.get("x-admin-token") ?? "";
  const a = Buffer.from(createHash("sha256").update(got).digest("hex"));
  const b = Buffer.from(TOKEN_SHA256);
  return got.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export async function POST(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const mode = new URL(req.url).searchParams.get("mode");
  if (mode !== "dry" && mode !== "apply") return NextResponse.json({ error: "mode=dry|apply" }, { status: 400 });
  const url = process.env.SIMPDB_KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.SIMPDB_KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return NextResponse.json({ error: "store not configured" }, { status: 503 });
  const r = new Redis({ url, token });
  const lines: string[] = [];
  const log = (s: string) => lines.push(s);
  try {
    if (mode === "apply") {
      const ok = await r.set(`${P}:admin:backfill-game-boards:applied`, String(Date.now()), { nx: true, ex: 7 * 24 * 3600 });
      if (ok !== "OK") return NextResponse.json({ error: "already applied" }, { status: 409 });
    } else {
      const n = await r.incr(`${P}:admin:backfill-game-boards:dry`);
      if (n === 1) await r.expire(`${P}:admin:backfill-game-boards:dry`, 24 * 3600);
      if (n > 5) return NextResponse.json({ error: "dry-run limit" }, { status: 429 });
    }
    const season = Math.max(1, seasonAt());
    if (season !== 1) return NextResponse.json({ error: `only season 1 is supported (now ${season})` }, { status: 400 });
    const keep = POINTS_CONFIG.ledgerKeep;
    const now = Date.now();
    const dow = (new Date(now).getUTCDay() + 6) % 7;
    const weekStart = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() - dow);
    const week = new Date(weekStart).toISOString().slice(0, 10);
    const balPrefix = K.bal("");
    const wallets = new Set<string>();
    let cursor = "0";
    do {
      const [next, keys] = await r.scan(cursor, { match: `${balPrefix}*`, count: 1000 });
      cursor = String(next);
      for (const k of keys) wallets.add(k.slice(balPrefix.length));
    } while (cursor !== "0");
    for (const m of await r.zrange(K.lb(season), 0, -1)) wallets.add(String(m));

    type Row = { a: string; bal: number; lb: number; identity: number; fromLedger: number | null; complete: boolean; adjust: number; otherHouse: number; olderSeasons: number; value: number; weekCovered: boolean; weekNet: number; weekRounds: number; weekLive: string[] };
    const rows: Row[] = [];
    let mismatches = 0;
    for (const a of wallets) {
      const [balRaw, lbRaw, ledger]: [unknown, number | null, unknown[]] = await Promise.all([r.get(K.bal(a)), r.zscore(K.lb(season), a), r.lrange<unknown>(K.ledger(a), 0, -1)]);
      const bal = Number(balRaw ?? 0);
      const lb = Number(lbRaw ?? 0);
      const identity = bal - lb;
      const entries: Entry[] = ledger.map((e) => (typeof e === "string" ? JSON.parse(e) : e) as Entry);
      const complete = entries.length < keep;
      let fromLedger: number | null = null;
      let otherHouse = 0;
      let olderSeasons = 0;
      if (complete) {
        fromLedger = 0;
        for (const e of entries) {
          if (e.pool === null || e.pool === undefined) {
            if (String(e.reason).startsWith("game:") && e.season === season) fromLedger += e.amount;
            else otherHouse += e.amount;
          } else if (e.season !== season) olderSeasons += e.amount;
        }
      }
      const weekCovered = complete || (entries.length > 0 && Number(entries[entries.length - 1].ts) < weekStart);
      let weekNet = 0;
      for (const e of entries) {
        if (Number(e.ts) < weekStart || !String(e.reason).startsWith("game:")) continue;
        weekNet += e.amount;
      }
      const weekRounds = roundsPlayed(entries as never, weekStart);
      const weekLive: string[] = liveRoundsPlayed(entries as never, weekStart);
      const adjust = complete ? identity - (fromLedger ?? 0) : 0;
      const value = identity - adjust;
      if (complete && adjust !== 0) mismatches++;
      rows.push({ a, bal, lb, identity, fromLedger, complete, adjust, otherHouse, olderSeasons, value, weekCovered, weekNet, weekRounds, weekLive: [...weekLive] });
    }

    const played = rows.filter((x) => x.value !== 0);
    log(`season ${season} · prefix ${P === "{pts}" ? "(production)" : "(custom)"} · ${rows.length} wallets with a balance`);
    log(`  wallets with a game result: ${played.length}`);
    log(`  net game result, all wallets: ${played.reduce((s, x) => s + x.value, 0).toLocaleString("en-US")}`);
    log(`  incomplete ledgers (identity only): ${rows.filter((x) => !x.complete).length}`);
    log(`  ledger ≠ identity (ledger used): ${mismatches}`);
    for (const x of rows.filter((y) => y.complete && y.adjust !== 0).slice(0, 20))
      log(`    ${short(x.a)} bal ${x.bal} lb ${x.lb} → identity ${x.identity}, ledger ${x.fromLedger} (other house ${x.otherHouse}, older seasons ${x.olderSeasons})`);
    const weekRows = rows.filter((x) => x.weekCovered && x.weekRounds > 0);
    log(`  week ${week}: ${weekRows.length} wallets played (ledger short of Monday: ${rows.filter((x) => !x.weekCovered && x.weekNet !== 0).length})`);
    for (const x of [...weekRows].sort((p, q) => q.weekNet - p.weekNet).slice(0, 8)) log(`    ${short(x.a)} week ${x.weekNet > 0 ? "+" : ""}${x.weekNet} · ${x.weekRounds} rounds`);
    log("  biggest game results:");
    for (const x of [...played].sort((p, q) => Math.abs(q.value) - Math.abs(p.value)).slice(0, 10)) log(`    ${short(x.a)} games ${x.value > 0 ? "+" : ""}${x.value} · season points ${x.lb}`);

    if (mode === "dry") {
      log("dry run: nothing written.");
      return NextResponse.json({ mode, lines }, { headers: { "cache-control": "no-store" } });
    }
    let wrote = 0;
    for (const x of rows) {
      try {
        await r.eval(SET_LUA, [K.bal(x.a), K.lb(season), K.gameNet(season), K.lbTotal(season)], [x.a, String(x.adjust)]);
        wrote++;
      } catch (e) {
        log(`  failed for ${short(x.a)}: ${String(e instanceof Error ? e.message : e).split("\n")[0].slice(0, 120)}`);
      }
    }
    log(`applied: ${wrote}/${rows.length} wallets set on gnet:${season} and lbt:${season}`);
    let wk = 0;
    for (const x of weekRows) {
      try {
        await r.zadd(K.gameWeek(week), { score: x.weekNet, member: x.a });
        await r.zadd(K.gameWeekRounds(week), { score: x.weekRounds, member: x.a });
        for (const id of x.weekLive) await r.set(K.ref("n", x.a, id), "1", { nx: true, ex: 60 * 60 * 24 * 30 });
        wk++;
      } catch (e) {
        log(`  week board failed for ${short(x.a)}: ${String(e instanceof Error ? e.message : e).split("\n")[0].slice(0, 120)}`);
      }
    }
    if (wk) {
      await r.expire(K.gameWeek(week), 5_184_000);
      await r.expire(K.gameWeekRounds(week), 5_184_000);
    }
    log(`applied: ${wk} wallets on the week ${week} game board`);
    return NextResponse.json({ mode, lines }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[admin/backfill-game-boards] failed", e instanceof Error ? e.message : "error");
    return NextResponse.json({ error: "failed", lines }, { status: 500 });
  }
}
