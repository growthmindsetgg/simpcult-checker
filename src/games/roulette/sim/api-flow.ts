/**
 * API flow test against a DEV server (in-memory points store, dev session secret).
 *
 *   NEXT_DIST_DIR=.next-rl POINTS_ADMINS=0x1111111111111111111111111111111111111111 npx next dev -p 3062
 *   node src/games/roulette/sim/run.mjs --api http://localhost:3062
 *
 * Mints dev session cookies with the dev-only fallback secret (the server refuses that secret in
 * production), grants points through the admin route, then checks: auth, strict layout
 * validation, a settled spin that moves exactly −stake + win, browser-side verification of the
 * revealed seed, double-click idempotency (concurrent identical requests settle one spin), a
 * reordered retry, a spent commitment, pacing, insufficient balance and the ledger reasons.
 */
import { createHmac, randomBytes } from "node:crypto";
import { verifySpin } from "../fair";
import type { RouletteSpinResponse, RouletteState } from "../types";

const BASE = process.argv.find((a) => a.startsWith("http")) ?? "http://localhost:3062";
const DEV_SECRET = "dev-secret-dev-secret-dev-secret-dev-secret";
const ADMIN = "0x1111111111111111111111111111111111111111";
const BROKE = `0x${randomBytes(20).toString("hex")}`;

function cookieFor(address: string) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ address, method: "siwe", balance: 1, iat: now, exp: now + 3600 })).toString("base64url");
  const sig = createHmac("sha256", DEV_SECRET).update(payload).digest("base64url");
  return `simp_session=${payload}.${sig}`;
}

let pass = 0;
const fails: string[] = [];
const ok = (cond: unknown, name: string, extra?: unknown) => {
  if (cond) pass++;
  else fails.push(`${name}${extra !== undefined ? ` (${JSON.stringify(extra).slice(0, 200)})` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call<T = unknown>(path: string, opts: { cookie?: string; body?: unknown; method?: string; raw?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.body !== undefined || opts.raw !== undefined) headers["content-type"] = "application/json";
  const r = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body !== undefined || opts.raw !== undefined ? "POST" : "GET"),
    headers,
    body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
  });
  const data = (await r.json().catch(() => ({}))) as T & { code?: string; error?: string };
  return { status: r.status, data };
}

const me = cookieFor(ADMIN);
const seed = () => randomBytes(9).toString("base64url");
const state = async () => (await call<RouletteState>("/api/games/roulette/state", { cookie: me })).data;
const spinReq = (bets: unknown, clientSeed: string, serverSeedHash: string | null, cookie = me) =>
  call<RouletteSpinResponse>("/api/games/roulette/spin", { cookie, body: { bets, clientSeed, serverSeedHash } });

// ── auth ──
ok((await call("/api/games/roulette/state")).status === 401, "state without a session is 401");
ok((await spinReq([{ spot: "red", amount: 10 }], seed(), "0".repeat(64), "")).status === 401, "spin without a session is 401");

// ── grant ──
const grant = await call<{ balance: number }>("/api/admin/points/grant", {
  cookie: me,
  body: { address: ADMIN, amount: 50_000, bucket: "active", note: "roulette api test", refId: `rl-${randomBytes(6).toString("hex")}` },
});
ok(grant.status === 200, "admin grant works", grant.data);

let s = await state();
ok(typeof s.serverSeedHash === "string" && /^[0-9a-f]{64}$/.test(s.serverSeedHash) && Number.isInteger(s.nonce), "state shows a commitment and its nonce", s);
const startBalance = s.balance;

// ── strict validation ──
const badLayouts: [unknown, string][] = [
  [[{ spot: "split:1-5", amount: 10 }], "non-adjacent split"],
  [[{ spot: "corner:3-4-6-7", amount: 10 }], "corner over the edge"],
  [[{ spot: "street:2-3-4", amount: 10 }], "misaligned street"],
  [[{ spot: "line:2-3-4-5-6-7", amount: 10 }], "misaligned six line"],
  [[{ spot: "red", amount: 5 }], "under 10 points"],
  [[{ spot: "red", amount: 12.5 }], "fractional"],
  [[{ spot: "red", amount: 9000 }, { spot: "black", amount: 1500 }], "total over 10,000"],
  [[], "empty"],
  [{ spot: "red", amount: 10 }, "not an array"],
];
for (const [bets, name] of badLayouts) {
  const r = await spinReq(bets, seed(), s.serverSeedHash);
  ok(r.status === 400 && r.data.code === "bad-request", `refuses ${name}`, r);
}
ok((await call("/api/games/roulette/spin", { cookie: me, raw: "{nope" })).status === 400, "refuses broken JSON");
ok((await spinReq([{ spot: "red", amount: 10 }], "bad seed!", s.serverSeedHash)).status === 400, "refuses a bad client seed");
s = await state();
ok((await state()).balance === startBalance, "refused requests move no points");

// ── one real spin ──
const layout = [
  { spot: "straight:17", amount: 25 },
  { spot: "red", amount: 100 },
  { spot: "corner:16-17-19-20", amount: 10 },
  { spot: "dozen:2", amount: 50 },
  { spot: "four:0-1-2-3", amount: 10 },
];
const total = 195;
const seed1 = seed();
const r1 = await spinReq(layout, seed1, s.serverSeedHash);
ok(r1.status === 200, "a valid spin settles", r1.data);
const res = r1.data;
ok(Number.isInteger(res.pocket) && res.pocket >= 0 && res.pocket <= 36, "pocket is 0–36");
ok(res.total === total && res.nonce === s.nonce && res.serverSeedHash === s.serverSeedHash, "the spin used the committed seed and nonce");
ok(res.balance === startBalance - total + res.totalWin, "balance moved by exactly −stake + win", { start: startBalance, total, win: res.totalWin, after: res.balance });
ok(res.bets.map((b) => b.spot).join() === [...layout].map((b) => b.spot).sort().join(), "server returns the canonical (sorted) layout");
const v = await verifySpin({ serverSeed: res.serverSeed, serverSeedHash: res.serverSeedHash, clientSeed: res.clientSeed, nonce: res.nonce, bets: res.bets, pocket: res.pocket, totalWin: res.totalWin });
ok(v.hashOk && v.outcomeOk, "the revealed seed verifies (hash, pocket and payout)");
ok(res.nextServerSeedHash && res.nextServerSeedHash !== res.serverSeedHash && res.nextNonce === res.nonce + 1, "a fresh commitment with the next nonce");
console.log(`spin 1: pocket ${res.pocket}, staked ${res.total}, returned ${res.totalWin}`);

// replay of the very same request: same spin, no extra movement
const replay = await spinReq(layout, seed1, s.serverSeedHash);
ok(replay.status === 200 && replay.data.replayed && replay.data.spinId === res.spinId, "an identical retry replays the same spin", replay.data);
// the same chips in another order is still the same spin
const reordered = await spinReq([...layout].reverse(), seed1, s.serverSeedHash);
ok(reordered.status === 200 && reordered.data.spinId === res.spinId && reordered.data.balance === res.balance, "a reordered retry is the same spin");
// a different request on a spent commitment
const stale = await spinReq([{ spot: "black", amount: 10 }], seed(), s.serverSeedHash);
ok(stale.status === 409 && stale.data.code === "stale-commit", "a spent commitment is refused as stale", stale.data);

// ── pacing ──
const quick = await spinReq([{ spot: "black", amount: 10 }], seed(), res.nextServerSeedHash);
ok(quick.status === 429 || quick.status === 200, "a new spin inside a second is paced (or allowed if the second passed)", quick.status);
await sleep(1200);

// ── double click: two identical requests at once settle ONE spin ──
s = await state();
const before = s.balance;
const seed2 = seed();
const dbl = [{ spot: "odd", amount: 40 }, { spot: "split:0-2", amount: 10 }];
const [d1, d2] = await Promise.all([spinReq(dbl, seed2, s.serverSeedHash), spinReq(dbl, seed2, s.serverSeedHash)]);
const okOnes = [d1, d2].filter((r) => r.status === 200);
const winner = okOnes[0]?.data;
// the loser either joined the same spin (200, same id) or saw "busy" (409), which the client retries with the same body
ok(okOnes.length >= 1 && okOnes.every((r) => r.data.spinId === winner?.spinId), "concurrent identical requests share one spin id", [d1.status, d2.status]);
if (okOnes.length < 2) {
  await sleep(300);
  const retry = await spinReq(dbl, seed2, s.serverSeedHash);
  ok(retry.status === 200 && retry.data.spinId === winner?.spinId, "the double-click retry returns that same spin", retry.data);
}
const after = (await state()).balance;
ok(winner && after === before - 50 + winner.totalWin, "the double click moved points once", { before, after, win: winner?.totalWin });

// ── insufficient ──
const broke = cookieFor(BROKE);
const bs = (await call<RouletteState>("/api/games/roulette/state", { cookie: broke })).data;
ok(bs.balance === 0 && bs.serverSeedHash, "a fresh wallet starts at 0 with a commitment");
const poor = await spinReq([{ spot: "red", amount: 10 }], seed(), bs.serverSeedHash, broke);
ok(poor.status === 402 && poor.data.code === "insufficient" && poor.data.serverSeedHash === bs.serverSeedHash, "insufficient keeps the same commitment", poor.data);

// ── ledger reasons and refIds ──
const led = await call<{ entries: { reason: string; refId: string; amount: number }[] }>("/api/points/ledger?limit=20", { cookie: me });
const mine = led.data.entries.filter((e) => e.refId === res.spinId);
ok(mine.some((e) => e.reason === "game:roulette:bet" && e.amount === -total), "the stake is a game:roulette:bet debit with the spin id as refId", mine);
ok(res.totalWin === 0 || mine.some((e) => e.reason === "game:roulette:win" && e.amount === res.totalWin), "the win is a game:roulette:win credit with the same refId", mine);
ok(led.data.entries.filter((e) => e.refId === res.spinId && e.reason === "game:roulette:bet").length === 1, "exactly one debit for the retried spin");

// ── history ──
const hist = await state();
ok(hist.recent.length >= 2 && hist.recent[0].spinId === winner?.spinId && hist.recent.some((r) => r.spinId === res.spinId), "state lists recent spins, newest first");

console.log(`\n${pass} passed, ${fails.length} failed`);
for (const f of fails) console.log(`  FAIL ${f}`);
if (fails.length) process.exitCode = 1;
