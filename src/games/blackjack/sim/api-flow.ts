/**
 * End-to-end API check for 21 against a running dev server (in-memory store or a test Redis):
 *
 *   NEXT_DIST_DIR=.next-bj POINTS_ADMINS=0x1111111111111111111111111111111111111111 npx next dev -p 3061
 *   BJ_BASE=http://localhost:3061 SIM_ENTRY=api-flow.ts node src/games/blackjack/sim/run.mjs
 *
 * Signs dev sessions with the dev secret, grants test points through the admin route, then plays
 * real hands: input validation, the no-peek guarantee, idempotent double clicks, stale / illegal
 * moves, insufficient points, a crash between a double's debit and its save (BJ_FAULTS=1), the rate
 * limit, browser-side verification of every settled hand,
 * and that the balance moved by exactly (returned − staked) over the session.
 */
import { createHmac, randomBytes } from "node:crypto";
import { RANKS, SUITS, type Action, type Round } from "../engine";
import { verifyHand } from "../fair";
import type { BlackjackState, HandResponse } from "../types";
import { basicStrategy } from "./strategy";

const BASE = process.env.BJ_BASE ?? "http://localhost:3061";
const SECRET = process.env.SESSION_SECRET ?? "dev-secret-dev-secret-dev-secret-dev-secret";
const ADMIN = "0x1111111111111111111111111111111111111111";
const HANDS = Number(process.env.BJ_HANDS ?? 30);

let failed = 0;
let passed = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) passed++;
  else {
    failed++;
    console.error(`  FAIL ${msg}`);
  }
};

function session(address: string) {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ address, method: "siwe", balance: 1, iat: now, exp: now + 3600 })).toString("base64url");
  const sig = createHmac("sha256", SECRET).update(payload).digest("base64url");
  return `simp_session=${payload}.${sig}`;
}
const randomAddress = () => `0x${randomBytes(20).toString("hex")}`;

type Res<T> = { status: number; body: T & { code?: string; error?: string; hand?: HandResponse | null; serverSeedHash?: string | null; nonce?: number | null } };
async function call<T>(cookie: string | null, path: string, body?: unknown, raw?: string, extra: Record<string, string> = {}): Promise<Res<T>> {
  const r = await fetch(`${BASE}${path}`, {
    method: body === undefined && raw === undefined ? "GET" : "POST",
    headers: { "content-type": raw !== undefined ? "text/plain" : "application/json", ...(cookie ? { cookie } : {}), ...extra },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await r.text();
  let parsed: unknown = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  return { status: r.status, body: parsed as Res<T>["body"] };
}

async function grant(address: string, amount: number) {
  const r = await call<{ balance: number }>(session(ADMIN), "/api/admin/points/grant", {
    address,
    amount,
    bucket: "active",
    note: "21 api test",
    mode: "grant",
    refId: `bjtest-${randomBytes(6).toString("hex")}`,
  });
  if (r.status !== 200) throw new Error(`grant failed ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.balance;
}

const seed = () => randomBytes(8).toString("hex");
const id = (code: string) => SUITS.indexOf(code[1]) * 13 + RANKS.indexOf(code[0]);

/** basic strategy from what the player can see */
function choose(h: HandResponse): Action {
  const t = h.table;
  const round = {
    bet: t.bet,
    hands: t.hands.map((x) => ({ cards: x.cards.map(id), bet: x.bet, doubled: x.doubled, split: x.split, done: x.done })),
    active: t.active,
    dealer: [id(t.dealer.cards[0]!)],
    cursor: 0,
    phase: t.phase,
    actions: new Array(t.seq).fill("hit"),
    results: null,
  } as Round;
  return basicStrategy(round);
}

function checkHidden(h: HandResponse, where: string) {
  if (h.table.phase !== "player") return;
  ok(h.table.dealer.cards.length === 2 && h.table.dealer.cards[1] === null, `${where}: hole card hidden`);
  ok(!("serverSeed" in h) && !("actions" in h), `${where}: no seed or action log mid-hand`);
  const s = JSON.stringify(h);
  ok(!/cursor|shoe|deck|order/i.test(s), `${where}: nothing about the shoe in the response`);
}

async function verify(h: HandResponse, where: string) {
  ok(h.table.phase === "done" && !!h.serverSeed && !!h.actions, `${where}: settled hand reveals its seed`);
  if (!h.serverSeed || !h.actions) return;
  const v = await verifyHand({
    serverSeed: h.serverSeed,
    serverSeedHash: h.serverSeedHash,
    clientSeed: h.clientSeed,
    nonce: h.nonce,
    bet: h.bet,
    actions: h.actions,
    hands: h.table.hands.map((x) => x.cards),
    dealer: h.table.dealer.cards as string[],
    totalReturn: h.table.returned ?? -1,
  });
  ok(v.hashOk && v.outcomeOk, `${where}: verifies in the browser path (hash ${v.hashOk}, outcome ${v.outcomeOk})`);
}

// ── auth + validation ─────────────────────────────────────────────────────
{
  const r = await call(null, "/api/games/blackjack/state");
  ok(r.status === 401, `state without a session is 401 (got ${r.status})`);
  const d = await call(null, "/api/games/blackjack/deal", { bet: 10 });
  ok(d.status === 401, "deal without a session is 401");
}

const player = randomAddress();
const cookie = session(player);
await grant(player, 30_000);
let st = (await call<BlackjackState>(cookie, "/api/games/blackjack/state")).body;
ok(st.balance === 30_000 && /^[0-9a-f]{64}$/.test(st.serverSeedHash ?? "") && typeof st.nonce === "number" && st.hand === null, "fresh table: balance, a commitment with its hand number, no hand");
const startBalance = st.balance;
let hash = st.serverSeedHash!;
let nonce = st.nonce!;

{
  const bad = await call(cookie, "/api/games/blackjack/deal", { bet: 15, clientSeed: seed(), serverSeedHash: hash, nonce });
  ok(bad.status === 400, "an unlisted bet is refused");
  const bad2 = await call(cookie, "/api/games/blackjack/deal", { bet: 10, clientSeed: "no spaces!", serverSeedHash: hash, nonce });
  ok(bad2.status === 400, "a malformed client seed is refused");
  const bad3 = await call(cookie, "/api/games/blackjack/deal", undefined, "bet=10");
  ok(bad3.status === 415, "non-JSON is refused");
  const bad4 = await call(cookie, "/api/games/blackjack/action", { handId: "bj-xyz", seq: 0, action: "hit" });
  ok(bad4.status === 400, "a malformed hand id is refused");
  const bad5 = await call(cookie, "/api/games/blackjack/deal", { bet: 10, clientSeed: seed(), serverSeedHash: "0".repeat(64), nonce });
  ok(bad5.status === 409 && bad5.body.code === "stale-commit" && bad5.body.serverSeedHash === hash, "a wrong commitment is refused and the right one returned");
  const bad6 = await call(cookie, "/api/games/blackjack/deal", { bet: 10, clientSeed: seed(), serverSeedHash: hash, nonce: nonce + 1 });
  ok(bad6.status === 409 && bad6.body.code === "stale-commit" && bad6.body.nonce === nonce, "a hand number other than the committed one is refused");
  const bad7 = await call(cookie, "/api/games/blackjack/deal", { bet: 10, clientSeed: seed(), serverSeedHash: hash });
  ok(bad7.status === 400, "a deal without the hand number is refused");
}

// ── real hands ─────────────────────────────────────────────────────────────
let stakedTotal = 0;
let returnedTotal = 0;
let doubleClicks = 0;
let sawSplit = false;
let sawDouble = false;
for (let n = 0; n < HANDS; n++) {
  const bet = [10, 20, 50, 100][n % 4];
  const body = { bet, clientSeed: seed(), serverSeedHash: hash, nonce };
  let first = await call<HandResponse>(cookie, "/api/games/blackjack/deal", body);
  if (first.status === 429) {
    // the per-minute deal limit (long runs): wait it out, same request
    await new Promise((r) => setTimeout(r, (first.body as { retryAfterMs?: number }).retryAfterMs ?? 60_000));
    first = await call<HandResponse>(cookie, "/api/games/blackjack/deal", body);
  }
  ok(first.status === 200, `hand ${n}: deal ok (${first.status} ${first.body.error ?? ""})`);
  if (first.status !== 200) break;
  let h = first.body;
  checkHidden(h, `hand ${n} deal`);
  ok(h.nonce === body.nonce, `hand ${n}: dealt as the committed hand number`);

  if (n === 0) {
    const again = await call<HandResponse>(cookie, "/api/games/blackjack/deal", body);
    ok(again.status === 200 && again.body.handId === h.handId && again.body.replayed, "the same deal twice answers with the same hand");
    if (h.table.phase === "player") {
      const other = await call(cookie, "/api/games/blackjack/deal", { ...body, clientSeed: seed() });
      ok(other.status === 409 && other.body.code === "hand-live" && other.body.hand?.handId === h.handId, "a new deal while a hand is live is refused with that hand");
      const state = (await call<BlackjackState>(cookie, "/api/games/blackjack/state")).body;
      ok(state.hand?.handId === h.handId && state.serverSeedHash === null, "state resumes the live hand");
      if (state.hand) checkHidden(state.hand, "state mid-hand");
      const stale = await call(cookie, "/api/games/blackjack/action", { handId: h.handId, seq: 5, action: "stand" });
      ok(stale.status === 409 && stale.body.code === "stale-seq", "a move from the future is refused");
      if (!h.table.legal.split) {
        const ill = await call(cookie, "/api/games/blackjack/action", { handId: h.handId, seq: 0, action: "split" });
        ok(ill.status === 409 && ill.body.code === "illegal", "splitting a non-pair is refused");
      }
    }
  }

  while (h.table.phase === "player") {
    const a = choose(h);
    if (a === "split") sawSplit = true;
    if (a === "double") sawDouble = true;
    const mv = { handId: h.handId, seq: h.table.seq, action: a };
    // every third move is a double click: two identical requests at once
    if ((n + h.table.seq) % 3 === 0) {
      doubleClicks++;
      const [x, y] = await Promise.all([call<HandResponse>(cookie, "/api/games/blackjack/action", mv), call<HandResponse>(cookie, "/api/games/blackjack/action", mv)]);
      const good = [x, y].filter((r) => r.status === 200);
      ok(good.length >= 1, `hand ${n}: a double click lands once (${x.status}/${y.status})`);
      ok([x, y].every((r) => r.status === 200 || r.body.code === "busy"), `hand ${n}: the other click is busy or a replay`);
      if (good.length === 2) ok(good[0].body.table.seq === good[1].body.table.seq, `hand ${n}: both clicks see the same table`);
      // a retry after "busy" replays
      const retry = await call<HandResponse>(cookie, "/api/games/blackjack/action", mv);
      ok(retry.status === 200 && retry.body.replayed && retry.body.handId === h.handId, `hand ${n}: a retry of the same move replays it`);
      h = retry.body;
    } else {
      const r = await call<HandResponse>(cookie, "/api/games/blackjack/action", mv);
      ok(r.status === 200, `hand ${n}: ${a} ok (${r.status} ${r.body.error ?? ""})`);
      if (r.status !== 200) break;
      h = r.body;
    }
    checkHidden(h, `hand ${n} after ${a}`);
  }
  await verify(h, `hand ${n}`);
  stakedTotal += h.table.staked;
  returnedTotal += h.table.returned ?? 0;
  ok(h.balance === startBalance - stakedTotal + returnedTotal, `hand ${n}: balance ${h.balance} = start − staked + returned (${startBalance - stakedTotal + returnedTotal})`);
  hash = h.nextServerSeedHash!;
  nonce = h.nextNonce!;
  ok(typeof nonce === "number" && nonce > h.nonce, `hand ${n}: the next commitment carries a later hand number`);
  ok(/^[0-9a-f]{64}$/.test(hash ?? "") && hash !== h.serverSeedHash, `hand ${n}: a fresh commitment for the next hand`);
}
st = (await call<BlackjackState>(cookie, "/api/games/blackjack/state")).body;
ok(st.balance === startBalance - stakedTotal + returnedTotal, `ledger: ${st.balance} = ${startBalance} − ${stakedTotal} + ${returnedTotal}`);
ok(st.recent.length === Math.min(HANDS, 20), "recent hands listed with revealed seeds");
ok(st.recent.every((r) => /^[0-9a-f]{64}$/.test(r.serverSeed)), "recent hands carry their seeds");

// ── insufficient points ──────────────────────────────────────────────────
{
  const poor = randomAddress();
  const pc = session(poor);
  await grant(poor, 30);
  let s = (await call<BlackjackState>(pc, "/api/games/blackjack/state")).body;
  const r = await call(pc, "/api/games/blackjack/deal", { bet: 50, clientSeed: seed(), serverSeedHash: s.serverSeedHash, nonce: s.nonce });
  ok(r.status === 402 && r.body.code === "insufficient" && r.body.serverSeedHash === s.serverSeedHash, "a bet over the balance is refused, commitment kept");
  s = (await call<BlackjackState>(pc, "/api/games/blackjack/state")).body;
  ok(s.balance === 30, "nothing was taken");
  // 20 in: 10 left, so a double (another 20) must be refused and the hand go on
  let tries = 0;
  let tested = false;
  let hashP = s.serverSeedHash!;
  let nonceP = s.nonce!;
  while (!tested && tries++ < 25) {
    const d = await call<HandResponse>(pc, "/api/games/blackjack/deal", { bet: 20, clientSeed: seed(), serverSeedHash: hashP, nonce: nonceP });
    if (d.status !== 200) break;
    let h = d.body;
    if (h.table.phase === "player" && h.table.legal.double) {
      const x = await call(pc, "/api/games/blackjack/action", { handId: h.handId, seq: 0, action: "double" });
      ok(x.status === 402 && x.body.code === "insufficient" && x.body.hand?.table.phase === "player", "a double you can't cover is refused and the hand goes on");
      tested = true;
    }
    while (h.table.phase === "player") h = (await call<HandResponse>(pc, "/api/games/blackjack/action", { handId: h.handId, seq: h.table.seq, action: "stand" })).body;
    hashP = h.nextServerSeedHash!;
    nonceP = h.nextNonce!;
    const bal = h.balance ?? 0;
    if (bal < 20) await grant(poor, 20 - bal + 10);
  }
  ok(tested, "found a hand to test the short double on");
}

// ── a crash between a double's debit and the save (needs the server started with BJ_TEST_FAULTS=1) ──
if (process.env.BJ_FAULTS === "1") {
  const crash = randomAddress();
  const cc = session(crash);
  await grant(crash, 5_000);
  let s = (await call<BlackjackState>(cc, "/api/games/blackjack/state")).body;
  let tested = false;
  for (let tries = 0; tries < 30 && !tested; tries++) {
    const startBal = s.balance;
    const d = await call<HandResponse>(cc, "/api/games/blackjack/deal", { bet: 100, clientSeed: seed(), serverSeedHash: s.serverSeedHash, nonce: s.nonce });
    if (d.status !== 200) break;
    let h = d.body;
    if (h.table.phase === "player" && h.table.legal.double) {
      tested = true;
      const mv = { handId: h.handId, seq: 0, action: "double" };
      const boom = await call<HandResponse>(cc, "/api/games/blackjack/action", mv, undefined, { "x-bj-test-fault": "after-debit" });
      ok(boom.status === 503, `crash: the save after the double's debit fails (${boom.status})`);
      // the player tries a different move at the same point: the pending double is finished instead
      const sw = await call<HandResponse>(cc, "/api/games/blackjack/action", { handId: h.handId, seq: 0, action: "stand" });
      ok(sw.status === 409 && sw.body.code === "stale-seq", `crash: a different move can't replace the pending double (${sw.status} ${sw.body.code})`);
      const after = sw.body.hand;
      ok(!!after && after.table.hands[0].doubled && after.table.hands[0].cards.length === 3, "crash: the hand shows the double resolved (twice the bet, one card)");
      // and a retry of the double answers with that same move
      const retry = await call<HandResponse>(cc, "/api/games/blackjack/action", mv);
      ok(retry.status === 200 && retry.body.replayed === true && retry.body.table.hands[0].doubled, `crash: retrying the double replays it (${retry.status})`);
      h = retry.body;
      ok(h.table.phase === "done", "crash: the doubled hand is settled");
      await verify(h, "crash hand");
      const end = (await call<BlackjackState>(cc, "/api/games/blackjack/state")).body;
      ok(end.balance === startBal - h.table.staked + (h.table.returned ?? 0) && h.table.staked === 200, `crash: exactly one bet + one double charged, then paid (${end.balance} = ${startBal} − ${h.table.staked} + ${h.table.returned})`);
      s = end;
    } else {
      while (h.table.phase === "player") h = (await call<HandResponse>(cc, "/api/games/blackjack/action", { handId: h.handId, seq: h.table.seq, action: "stand" })).body;
      s = (await call<BlackjackState>(cc, "/api/games/blackjack/state")).body;
    }
  }
  ok(tested, "crash: found a hand to double");
} else console.log("(crash test skipped: start the dev server with BJ_TEST_FAULTS=1 and run with BJ_FAULTS=1)");

// ── rate limit ───────────────────────────────────────────────────────────
{
  const fast = randomAddress();
  const fc = session(fast);
  await grant(fast, 5_000);
  const s0 = (await call<BlackjackState>(fc, "/api/games/blackjack/state")).body;
  let h0 = s0.serverSeedHash!;
  let n0 = s0.nonce!;
  let limited = false;
  for (let i = 0; i < 45 && !limited; i++) {
    const d = await call<HandResponse>(fc, "/api/games/blackjack/deal", { bet: 10, clientSeed: seed(), serverSeedHash: h0, nonce: n0 });
    if (d.status === 429) {
      limited = true;
      ok(i >= 40, `the deal limit kicks in after 40 a minute (at ${i})`);
      break;
    }
    let h = d.body;
    while (h.table.phase === "player") h = (await call<HandResponse>(fc, "/api/games/blackjack/action", { handId: h.handId, seq: h.table.seq, action: "stand" })).body;
    h0 = h.nextServerSeedHash!;
    n0 = h.nextNonce!;
  }
  ok(limited, "rapid deals are rate-limited");
}

console.log(`\n${HANDS} hands, ${doubleClicks} double clicks, split seen: ${sawSplit}, double seen: ${sawDouble}`);
console.log(`${passed} checks passed, ${failed} failed`);
if (failed) process.exitCode = 1;
