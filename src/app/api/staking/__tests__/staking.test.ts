import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";
import { jar, send } from "@/lib/server/__tests__/browser";

/** The staking doors, and the extra spins of a staked NFT: shut until the owner opens them, then only for the staker. */
for (const k of ["NFT_CONTRACT", "TOKEN_CONTRACT_CHOG", "TOKEN_CONTRACT_MONCOCK", "TOKEN_CONTRACT_MOLANDAK"])
  process.env[`NEXT_PUBLIC_STAKING_${k}`] = wallet(0xc0de);
const { GET, POST } = await import("../route");
const { stakeChain } = await import("@/lib/staking/chain");
const { STAKING_STATUS } = await import("@/lib/staking/config");
const { hasSpinPerk } = await import("@/lib/server/spinperk");
const { startSpin } = await import("@/lib/server/playlimit");
const { encodeSession, SESSION_COOKIE } = await import("@/lib/server/session");

const SEASON_2 = Date.parse("2027-01-20T10:00:00Z");
const A = wallet(0xa1);
const B = wallet(0xb2);
const signIn = (who: string) => jar.set(SESSION_COOKIE, encodeSession({ address: who as `0x${string}`, method: "siwe", balance: 0 }));
type Answer = { status: number; error?: string; code?: string; live?: boolean; mine?: { asset: string; ref: string; playing: number | null }[]; spinNft?: string | null; games?: Record<string, { mine: unknown[] }> };
const post = async (body: unknown): Promise<Answer> => {
  const r = await POST(send("/api/staking", body));
  return { ...((await r.json()) as object), status: r.status };
};
/** who staked what, as the contract would say it */
const staked = new Map<string, string>();
let asked = 0;

beforeEach(() => {
  freshStores();
  jar.clear();
  staked.clear();
  asked = 0;
  globalThis.__simpRlLocal?.clear();
  globalThis.__simpSpinPerk = undefined;
  globalThis.__simpSpins = undefined;
  process.env.NEXT_PUBLIC_STAKING_ENABLED = "1";
  stakeChain.nft = async (asset, id) => (asked++, staked.has(`${asset}:${id}`) ? { staker: staked.get(`${asset}:${id}`)!, since: SEASON_2 - 3_600_000 } : null);
  stakeChain.tokens = async () => (asked++, null as never);
});

test("shut: the page gets the status, nothing can be sent in, and Monad isn't asked", async () => {
  delete process.env.NEXT_PUBLIC_STAKING_ENABLED;
  signIn(A);
  const r = (await (await GET()).json()) as { live: boolean; status: string };
  assert.deepEqual([r.live, r.status], [false, "under audit and control check – coming soon"]);
  assert.equal(r.status, STAKING_STATUS);
  const no = await post({ action: "play", asset: "chog", ref: "1" });
  assert.deepEqual([no.status, no.code], [409, "not_live"]);
  assert.equal(await hasSpinPerk(A), false);
  assert.equal(asked, 0);
});

test("open: bad orders are refused before Monad is asked", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: SEASON_2 });
  assert.equal((await post({ action: "play", asset: "chog", ref: "1" })).status, 401);
  signIn(A);
  for (const [body, code] of [
    [{ action: "play", asset: "toString", ref: "1" }, "bad_asset"],
    [{ action: "play", asset: "chog", ref: "01" }, "bad_ref"],
    [{ action: "play", asset: "chog", ref: 1 }, "bad_ref"],
    [{ action: "eat", asset: "chog", ref: "1" }, "bad_action"],
    [{ action: "play", asset: "r3tards", ref: "1" }, "bad_asset"],
    [{ action: "spins", asset: "chog", ref: "1" }, "bad_asset"],
  ] as const)
    assert.equal((await post(body)).code, code, JSON.stringify(body));
  assert.equal(asked, 0);
});

test("open: only the staker can send a Chog in, and sees it as their own", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: SEASON_2 });
  staked.set("chog:7", A);
  signIn(B);
  assert.equal((await post({ action: "play", asset: "chog", ref: "7" })).code, "not-staked");
  signIn(A);
  const yes = await post({ action: "play", asset: "chog", ref: "7" });
  assert.equal(yes.status, 200, yes.error);
  assert.deepEqual(yes.mine?.map((a) => [a.asset, a.ref, a.playing !== null]), [["chog", "7", true]]);
  signIn(B);
  const other = (await (await GET()).json()) as Answer;
  assert.deepEqual(other.games?.["chog-fight"].mine, []);
});

test("a staked r3tard: 90 spins a day with no hourly limit, for its staker alone, and not twice by passing it on", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: SEASON_2 });
  staked.set("r3tards:3", A);
  signIn(B);
  assert.equal((await post({ action: "spins", asset: "r3tards", ref: "3" })).code, "not_staked");
  signIn(A);
  assert.equal((await post({ action: "spins", asset: "r3tards", ref: "3" })).status, 200);
  let ok = 0;
  for (let i = 0; i < 120; i++) if ((await startSpin(A)).ok) ok++;
  assert.equal(ok, 90);
  // taken out and staked again by a friend on the same day
  staked.set("r3tards:3", B);
  signIn(B);
  assert.equal((await post({ action: "spins", asset: "r3tards", ref: "3" })).status, 200);
  assert.equal(await hasSpinPerk(B), false, "today it counted for the first wallet");
  t.mock.timers.setTime(SEASON_2 + 86_400_000);
  assert.equal(await hasSpinPerk(B), true, "from tomorrow for the second");
  assert.equal(await hasSpinPerk(A), false);
});
