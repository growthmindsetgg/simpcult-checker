#!/usr/bin/env node
/**
 * Backfill the display-only game boards for one season:
 *   gnet:<s>  net game result per wallet (wins − bets)
 *   lbt:<s>   season points + net game result ("with game wins" board)
 *
 * Before 2026-12-15 game transfers never wrote a board, so wallets that played
 * before the deploy have no `gnet` entry and aren't on `lbt`. Settlement keys
 * (bal, lb, lbb, pool) are only READ here, never written.
 *
 *   node scripts/points-backfill-game-boards.mjs            dry run (reads only, prints a report)
 *   node scripts/points-backfill-game-boards.mjs --apply    write the two boards
 *   --season N                                              default: the current season
 *
 * How the value is found, per wallet:
 *   - Every balance change is an instant emission (on lb:<s>), a season-end
 *     payout (none before season 1 ends) or a house transfer. So in season 1,
 *     game net = balance − lb:<1> − (non-game house transfers).
 *   - When the wallet's ledger is complete (fewer rows than the 500 kept),
 *     the game net is also summed straight from the ledger and the two are
 *     compared; any difference (a non-game house move, an older entry) is
 *     reported and the ledger figure wins.
 *   - The write happens inside one Lua call per wallet that re-reads bal and
 *     lb, so a spin landing mid-run can't be lost or counted twice (the deployed
 *     code moves bal and gnet together from then on). Setting absolute values
 *     makes reruns harmless.
 *   - The weekly board's rounds use the board's own rule (src/lib/points/rounds.ts):
 *     a solo game's bet is a round; a live arena round counts once, and only if
 *     one of its stakes wasn't cancelled, voided or refunded. Each live round it
 *     counts is also marked counted (the ref the live core counts it under at
 *     settlement), so settling it later doesn't count it twice.
 *
 * Needs UPSTASH_REDIS_REST_URL / _TOKEN in the environment (e.g. via
 * `vercel env run -e production -- node …`). Never prints them.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "src");
const require = createRequire(path.join(ROOT, "package.json"));
const argv = process.argv.slice(2);
const APPLY = argv.includes("--apply");
const seasonArg = argv.includes("--season") ? Number(argv[argv.indexOf("--season") + 1]) : null;

const URL_ENV = process.env.UPSTASH_REDIS_REST_URL ?? "";
const TOKEN_ENV = process.env.UPSTASH_REDIS_REST_TOKEN ?? "";
if (!URL_ENV || !TOKEN_ENV) {
  console.error("backfill: UPSTASH_REDIS_REST_URL / _TOKEN missing from the environment.");
  process.exit(2);
}
const redact = (v) => {
  let s = v instanceof Error ? (v.stack ?? v.message) : String(v);
  for (const x of [URL_ENV, TOKEN_ENV]) if (x) s = s.split(x).join("[redacted]");
  return s;
};

const { createJiti } = require("jiti");
const jiti = createJiti(path.join(ROOT, "scripts", "points-backfill-game-boards.mjs"), {
  fsCache: false,
  alias: { "@": SRC },
  virtualModules: { "server-only": {} },
});
const config = await jiti.import(path.join(SRC, "lib/points/config.ts"));
const { K } = await jiti.import(path.join(SRC, "lib/points/keys.ts"));
const { P } = await jiti.import(path.join(SRC, "lib/points/store.ts"));
const { countsAt, roundsPlayed, liveRoundsPlayed } = await jiti.import(path.join(SRC, "lib/points/rounds.ts"));
const { Redis } = require("@upstash/redis");
const r = new Redis({ url: URL_ENV, token: TOKEN_ENV });

const season = seasonArg ?? Math.max(1, config.seasonAt());
if (!Number.isSafeInteger(season) || season < 1) throw new Error("bad --season");
if (season !== 1) {
  // the balance identity needs every emission to sit on this season's board
  console.error(`backfill: only season 1 is supported (asked for ${season}); later seasons start with the new code in place.`);
  process.exit(2);
}

/*
 * KEYS: 1 bal, 2 lb, 3 gnet, 4 lbt   ARGV: 1 member, 2 adjust (non-game part of bal − lb)
 * gnet = bal − lb − adjust; lbt = lb + gnet. Zero results remove the member.
 */
const SET_LUA = `
local bal = tonumber(redis.call('GET', KEYS[1]) or '0')
local lb = tonumber(redis.call('ZSCORE', KEYS[2], ARGV[1]) or '0')
local g = bal - lb - tonumber(ARGV[2])
if g ~= 0 then redis.call('ZADD', KEYS[3], g, ARGV[1]) else redis.call('ZREM', KEYS[3], ARGV[1]) end
local t = lb + g
if t ~= 0 then redis.call('ZADD', KEYS[4], t, ARGV[1]) else redis.call('ZREM', KEYS[4], ARGV[1]) end
return {g, t}
`;

const keep = config.POINTS_CONFIG.ledgerKeep;
// this UTC week (Monday 00:00), for seeding the weekly game board from the ledgers
const now = Date.now();
const dow = (new Date(now).getUTCDay() + 6) % 7;
const weekStart = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate() - dow);
const week = new Date(weekStart).toISOString().slice(0, 10);
const balPrefix = K.bal("");
const wallets = new Set();
let cursor = "0";
do {
  const [next, keys] = await r.scan(cursor, { match: `${balPrefix}*`, count: 1000 });
  cursor = String(next);
  for (const k of keys) wallets.add(k.slice(balPrefix.length));
} while (cursor !== "0");
// anyone on the season board without a balance key (shouldn't happen) still gets a total
for (const m of await r.zrange(K.lb(season), 0, -1)) wallets.add(String(m));

const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const rows = [];
let mismatches = 0;
for (const a of wallets) {
  const [balRaw, lbRaw, ledger] = await Promise.all([
    r.get(K.bal(a)),
    r.zscore(K.lb(season), a),
    r.lrange(K.ledger(a), 0, -1),
  ]);
  const bal = Number(balRaw ?? 0);
  const lb = Number(lbRaw ?? 0);
  const identity = bal - lb;
  const entries = ledger.map((e) => (typeof e === "string" ? JSON.parse(e) : e));
  const complete = entries.length < keep;
  let fromLedger = null;
  let otherHouse = 0;
  let olderSeasons = 0;
  if (complete) {
    fromLedger = 0;
    for (const e of entries) {
      if (e.pool === null || e.pool === undefined) {
        // sPoints (`sp`): a stake moved the other balance, and its win is Points off the boards
        if (e.sp === "stake") continue;
        if (String(e.reason).startsWith("game:") && !e.sp && e.season === season) fromLedger += e.amount;
        else otherHouse += e.amount;
      } else if (e.season !== season) olderSeasons += e.amount;
    }
  }
  // weekly board: game entries since Monday, if the kept ledger reaches back that far
  const weekCovered = complete || (entries.length > 0 && Number(entries[entries.length - 1].ts) < weekStart);
  let weekNet = 0;
  for (const e of entries) {
    if (countsAt(e) < weekStart || !String(e.reason).startsWith("game:") || e.sp) continue;
    weekNet += e.amount;
  }
  const weekRounds = roundsPlayed(entries, weekStart);
  const weekLive = liveRoundsPlayed(entries, weekStart);
  const adjust = complete ? identity - fromLedger : 0;
  const value = identity - adjust;
  if (complete && adjust !== 0) mismatches++;
  rows.push({ a, bal, lb, identity, fromLedger, complete, adjust, otherHouse, olderSeasons, value, weekCovered, weekNet, weekRounds, weekLive });
}

const played = rows.filter((x) => x.value !== 0);
console.log(`season ${season} · prefix ${P === "{pts}" ? "(production)" : "(custom)"} · ${rows.length} wallets with a balance`);
console.log(`  wallets with a game result: ${played.length}`);
console.log(`  net game result, all wallets: ${played.reduce((s, x) => s + x.value, 0).toLocaleString("en-US")}`);
console.log(`  incomplete ledgers (identity only): ${rows.filter((x) => !x.complete).length}`);
console.log(`  ledger ≠ identity (ledger used): ${mismatches}`);
for (const x of rows.filter((y) => y.complete && y.adjust !== 0).slice(0, 20)) {
  console.log(
    `    ${short(x.a)} bal ${x.bal} lb ${x.lb} → identity ${x.identity}, ledger ${x.fromLedger} (other house ${x.otherHouse}, older seasons ${x.olderSeasons})`,
  );
}
const weekRows = rows.filter((x) => x.weekCovered && x.weekRounds > 0);
console.log(`  week ${week}: ${weekRows.length} wallets played (ledger short of Monday: ${rows.filter((x) => !x.weekCovered && x.weekNet !== 0).length})`);
for (const x of [...weekRows].sort((p, q) => q.weekNet - p.weekNet).slice(0, 8)) {
  console.log(`    ${short(x.a)} week ${x.weekNet > 0 ? "+" : ""}${x.weekNet} · ${x.weekRounds} rounds`);
}
console.log("  biggest game results:");
for (const x of [...played].sort((p, q) => Math.abs(q.value) - Math.abs(p.value)).slice(0, 10)) {
  console.log(`    ${short(x.a)} games ${x.value > 0 ? "+" : ""}${x.value} · season points ${x.lb}`);
}

if (!APPLY) {
  console.log("dry run: nothing written. rerun with --apply to set the boards.");
  process.exit(0);
}
let wrote = 0;
for (const x of rows) {
  try {
    await r.eval(SET_LUA, [K.bal(x.a), K.lb(season), K.gameNet(season), K.lbTotal(season)], [x.a, String(x.adjust)]);
    wrote++;
  } catch (e) {
    console.error(`  failed for ${short(x.a)}: ${redact(e).split("\n")[0]}`);
  }
}
console.log(`applied: ${wrote}/${rows.length} wallets set on gnet:${season} and lbt:${season}`);
// weekly board: set (not add) each wallet's ledger figure, so a rerun gives the same result
let wk = 0;
for (const x of weekRows) {
  try {
    await r.zadd(K.gameWeek(week), { score: x.weekNet, member: x.a });
    await r.zadd(K.gameWeekRounds(week), { score: x.weekRounds, member: x.a });
    // the live rounds counted here: marked as the live core's settlement count marks them (ledger.countGameRound)
    for (const id of x.weekLive) await r.set(K.ref("n", x.a, id), "1", { nx: true, ex: 60 * 60 * 24 * 30 });
    wk++;
  } catch (e) {
    console.error(`  week board failed for ${short(x.a)}: ${redact(e).split("\n")[0]}`);
  }
}
if (wk) {
  await r.expire(K.gameWeek(week), 5_184_000);
  await r.expire(K.gameWeekRounds(week), 5_184_000);
}
console.log(`applied: ${wk} wallets on the week ${week} game board`);
