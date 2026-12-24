/**
 * End-to-end check of the live arena's real routes against a running dev server (in-memory store):
 *
 *   SESSION_SECRET=dev-secret-dev-secret-dev-secret-dev-secret POINTS_ADMINS=0x1111111111111111111111111111111111111111 \
 *     NEXT_DIST_DIR=.next-live npx next dev -p 3062
 *   LIVE_BASE=http://localhost:3062 node src/games/arena/sim/run.mjs --live-api
 *
 * Sessions are signed with the dev secret, points granted through the admin route. Covers sign-in,
 * the same-origin check, validation, a duplicate bet (charged once), a concurrent burst, a short
 * balance, a new client's several picks / top-up / retry / cancel / late cancel, the bettors list, then waits for the lock (the reveal re-verifies in-process) and for
 * the show to end (the bet settles; the balance moves by exactly win − stake). Takes up to ~7 min.
 */
import { createHmac, randomBytes, webcrypto } from "node:crypto";
import { settle } from "../engine";
import { verifyRound } from "../fair";
import { BOT_MAX, BOT_MIN, LIVE, LIVE_BETS, LIVE_GAMES, cycleMsOf, roundsAt, type LiveGame } from "../live/schedule";
import type { FormGuide } from "../live/form";
import type { LiveBetResponse, LiveCancelResponse, LiveMine, LivePublic } from "../live/types";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

const BASE = process.env.LIVE_BASE ?? "http://localhost:3062";
const SECRET = process.env.SESSION_SECRET ?? "dev-secret-dev-secret-dev-secret-dev-secret";
const ADMIN = "0x1111111111111111111111111111111111111111";

let failed = 0;
let passed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) {
    passed++;
    console.log(`  pass  ${msg}`);
  } else {
    failed++;
    console.error(`  FAIL  ${msg}`);
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function session(address: string) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ address, method: "siwe", balance: 1, iat: now, exp: now + 3600 })).toString("base64url");
  const sig = createHmac("sha256", SECRET).update(payload).digest("base64url");
  return `simp_session=${payload}.${sig}`;
}
const addr = () => `0x${randomBytes(20).toString("hex")}`;

async function call<T>(cookie: string | null, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed: unknown = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  return { status: r.status, body: parsed as T & { code?: string; error?: string } };
}

async function grant(address: string, amount: number) {
  const r = await call<{ balance: number }>(session(ADMIN), "/api/admin/points/grant", { address, amount, bucket: "active", note: "live api test", mode: "grant", refId: `livetest-${randomBytes(6).toString("hex")}` });
  if (r.status !== 200) throw new Error(`grant failed ${r.status} ${JSON.stringify(r.body)}`);
}
// the game whose betting has the most time left (one of the three always has a minute or more)
/** the round to test: LIVE_GAME (e.g. molandak-race) or the open round that closes last */
const pickGame = (): LiveGame => (process.env.LIVE_GAME as LiveGame | undefined) ?? roundsAt(Date.now()).sort((a, b) => b.lockAt - a.lockAt)[0].game;
let G: LiveGame = pickGame();
const pub = async (game: LiveGame = G) => (await call<LivePublic>(null, `/api/games/arena/live?game=${game}&k=${Date.now()}`)).body;

let p = await pub();
while (p.now > p.slot.lockAt - 60_000) {
  console.log(`  …${p.slot.game} closes too soon; waiting 20 s`);
  await sleep(20_000);
  G = pickGame();
  p = await pub();
}
// every game answers with its own round
for (const g of LIVE_GAMES) {
  const x = await pub(g);
  ok(x.slot.game === g && x.lineup && /^[0-9a-f]{64}$/.test(x.serverSeedHash), `GET ?game=${g}: its own round #${x.slot.slot}`);
}
ok(p.lineup.entrants.length > 1 && /^[0-9a-f]{64}$/.test(p.serverSeedHash) && p.reveal === null, `public round: ${p.slot.game} #${p.slot.slot}, lineup + hash, no reveal while betting`);
ok(p.bots.length >= BOT_MIN && p.bots.length <= BOT_MAX && p.bots.every((b) => /^[A-Z][a-z]+$/.test(b.name)), `${p.bots.length} house names in the room, one word each`);
ok(Math.abs(p.now - Date.now()) < 2_000, "server clock stamped fresh");

// the form guide: only earlier rounds' results, never this round's, never a future round's
const form = (q: string) => call<FormGuide>(null, `/api/games/arena/live/form?${q}`);
const fg = await form(`game=${G}&slot=${p.slot.slot}`);
ok(
  fg.status === 200 &&
    fg.body.entries.map((e) => e.id).join() === p.lineup.entrants.map((e) => e.id).join() &&
    fg.body.entries.every((e) => e.last.every((x) => x.slot < p.slot.slot) && e.starts <= fg.body.window.rounds),
  `form guide for the open round: its lineup, only earlier rounds' results (${fg.status})`,
);
ok((await form(`game=${G}&slot=${p.slot.slot + 1}`)).status === 400, "form guide for a future round: 400");
ok((await form(`game=${G}&slot=${p.slot.slot - 13}`)).status === 400, "form guide too far back: 400");
ok((await form("game=slot")).status === 400 && (await form(`game=${G}&slot=1.5`)).status === 400, "form guide for a solo game or a bad slot: 400");

const player = addr();
const twin = addr();
const poor = addr();
await grant(player, 1_000);
await grant(twin, 1_000);
await grant(poor, 20);
const me = session(player);
const bet = { game: G, slot: p.slot.slot, pick: 0, stake: 50, serverSeedHash: p.serverSeedHash };

ok((await call(null, "/api/games/arena/live/bet", bet)).status === 401, "signed out: 401");
ok((await call(me, "/api/games/arena/live/bet", bet, { origin: "https://evil.example" })).status === 403, "cross-site: 403");
ok((await call(me, "/api/games/arena/live/bet", { ...bet, stake: 51 })).status === 400, "off-step stake: 400");
ok((await call(me, "/api/games/arena/live/bet", { ...bet, pick: 9 })).status === 400, "no such contestant: 400");
const stale = await call(me, "/api/games/arena/live/bet", { ...bet, serverSeedHash: "0".repeat(64) });
ok(stale.status === 409 && stale.body.code === "stale", "stale commitment: 409 stale");
ok((await call(me, "/api/games/arena/live/bet", { ...bet, slot: bet.slot - 1 })).status === 409, "another round: 409");
ok((await call(me, "/api/games/arena/live/bet", { ...bet, game: "slot" })).status === 400, "not a live game: 400");

const first = await call<LiveBetResponse>(me, "/api/games/arena/live/bet", bet);
ok(first.status === 200 && first.body.bet.status === "placed" && first.body.balance === 950, `bet placed, balance 950 (got ${first.status} ${first.body.balance})`);
const again = await call<LiveBetResponse>(me, "/api/games/arena/live/bet", bet);
ok(again.status === 200 && again.body.balance === 950, "the same bet again: same bet, charged once");
const other = await call(me, "/api/games/arena/live/bet", { ...bet, pick: 1 });
ok(other.status === 409 && other.body.code === "already", "a second, different bet: 409 already");

const burst = await Promise.all(Array.from({ length: 6 }, () => call<LiveBetResponse>(session(twin), "/api/games/arena/live/bet", { ...bet, pick: 1, stake: 100 })));
const twinMine = (await call<LiveMine>(session(twin), "/api/games/arena/live/me")).body;
ok(burst.every((r) => r.status === 200 || r.status === 503 || (r.status === 409 && r.body.code === "busy")) && twinMine.balance === 900, `6 identical bets at once: charged once (balance ${twinMine.balance})`);

const short = await call(session(poor), "/api/games/arena/live/bet", bet);
const poorMine = (await call<LiveMine>(session(poor), "/api/games/arena/live/me")).body;
ok(short.status === 402 && poorMine.balance === 20 && poorMine.bets.length === 0, "short balance: 402, nothing taken, no bet left behind");

// a new client: several picks, a top-up and its retry, a cancel inside the 5 s, one after it
const multi = addr();
await grant(multi, 2_000);
const mc = session(multi);
const R = () => randomBytes(8).toString("hex");
const nPick = Math.min(p.lineup.entrants.length, LIVE_BETS.maxPicks);
const mb = (pick: number, stake: number, req = R()) => call<LiveBetResponse>(mc, "/api/games/arena/live/bet", { ...bet, pick, stake, req });
const cx = (n: number | undefined) => call<LiveCancelResponse>(mc, "/api/games/arena/live/cancel", { game: G, slot: bet.slot, n });
const placed = [];
for (let i = 0; i < nPick; i++) placed.push(await mb(i, 100));
ok(placed.every((x, i) => x.status === 200 && x.body.bet.status === "placed" && x.body.bet.n === i), `new client: ${nPick} picks, stakes 0–${nPick - 1}`);
if (p.lineup.entrants.length > LIVE_BETS.maxPicks) {
  const fourth = await mb(LIVE_BETS.maxPicks, 10);
  ok(fourth.status === 409 && fourth.body.code === "limit", `a ${LIVE_BETS.maxPicks + 1}th pick: 409 limit`);
}
const reqTop = R();
const top = await mb(0, 250, reqTop);
const topAgain = await mb(0, 250, reqTop);
ok(top.status === 200 && topAgain.status === 200 && topAgain.body.bet.n === top.body.bet.n && topAgain.body.balance === 2_000 - 100 * nPick - 250, "a top-up, and its retry (same request id): charged once");
const c1 = await cx(top.body.bet.n);
const c2 = await cx(top.body.bet.n);
ok(c1.status === 200 && c1.body.bet.status === "cancelled" && c2.status === 200 && c2.body.balance === 2_000 - 100 * nPick, `cancel inside ${LIVE_BETS.cancelMs / 1000} s: refunded; cancelling again is the same cancel (${c1.status}/${c2.status})`);
const keep = await mb(1, 50);
await sleep(LIVE_BETS.cancelMs + LIVE_BETS.cancelGraceMs + 500);
const tooLate = await cx(keep.body.bet.n);
ok(tooLate.status === 409 && tooLate.body.code === "too-late", "a cancel after the 5 s: 409 too-late");
const multiMine = (await call<LiveMine>(mc, "/api/games/arena/live/me")).body;
const multiStake = 100 * nPick + 50;
ok(multiMine.balance === 2_000 - multiStake && multiMine.bets.length === nPick + 2 && multiMine.bets.filter((x) => x.status === "cancelled").length === 1, `your bets: ${multiMine.bets.length} stakes, one cancelled, balance ${multiMine.balance}`);

await sleep(3_500); // the public view is shared for 3 s per instance
const listed = await pub();
ok(
  listed.bettors.length === 2 + nPick && listed.bettors.every((b) => b.name.includes("…")) && listed.bettors.filter((b) => b.stake === 150).length === 1,
  `the bettors list: one row per wallet and pick (${listed.bettors.length}), stakes added up, a cancelled stake left out, addresses shortened`,
);

// the lock: the seed is revealed and the round re-verifies
await sleep(Math.max(0, p.slot.lockAt - Date.now() + 1_500));
const late = await call(session(poor), "/api/games/arena/live/bet", { ...bet, stake: 10 });
ok(late.status === 409 && late.body.code === "closed", "after the lock: 409 closed");
let r = await pub();
for (let i = 0; i < 5 && !r.reveal; i++) {
  await sleep(1_000);
  r = await pub();
}
ok(!!r.reveal, "seed revealed at the lock");
const rv = r.reveal!;
// priced by the round's lock time, as settlement and fair.verifyRound price it (engine.winOf)
const want = settle(r.lineup, 0, 50, rv.winner, r.slot.lockAt).win;
const v = await verifyRound({ game: r.slot.game, serverSeed: rv.serverSeed, serverSeedHash: rv.serverSeedHash, clientSeed: rv.clientSeed, nonce: rv.nonce, pick: 0, stake: 50, winner: rv.winner, win: want }, r.lineup);
ok(v.hashOk && v.outcomeOk, "the revealed round re-verifies");

// the show ends: the bet settles on the bettor's next look
await sleep(Math.max(0, p.slot.lockAt + rv.showMs - Date.now() + 1_000));
const mine = (await call<LiveMine>(me, "/api/games/arena/live/me")).body;
const b = mine.bets.find((x) => x.slot === p.slot.slot && x.game === p.slot.game);
ok(b?.status === "settled" && b.win === want, `settled: win ${b?.win} (expected ${want})`);
ok(mine.balance === 1_000 - 50 + want, `balance moved by exactly win − stake (${mine.balance})`);
const mine2 = (await call<LiveMine>(me, "/api/games/arena/live/me")).body;
ok(mine2.balance === mine.balance, "checking again pays nothing twice");
const multiWant = [...Array(nPick).keys()].reduce((a, i) => a + settle(r.lineup, i, 100, rv.winner, r.slot.lockAt).win, 0) + settle(r.lineup, 1, 50, rv.winner, r.slot.lockAt).win;
const multiAfter = (await call<LiveMine>(mc, "/api/games/arena/live/me")).body;
ok(multiAfter.balance === 2_000 - multiStake + multiWant && multiAfter.bets.every((x) => x.status === "settled" || x.status === "cancelled"), `the new client's stakes each settled on their own: balance ${multiAfter.balance} (expected ${2_000 - multiStake + multiWant})`);
await sleep(3_500);
const done = await pub();
ok(Array.isArray(done.results), "results published for the round");

console.log(`\n${passed} passed, ${failed} failed (${p.slot.game} round ${p.slot.slot}; ${LIVE_GAMES.length} games, each every ${cycleMsOf(p.slot.slot) / 60000} min)`);
if (failed) process.exit(1);
