/** The list of all NFT owners: whole or not at all, asked once for everybody, and what a snapshot does without it. */
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { chain, plugIn, plugOut } from "./chain";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const { ownerMap, tokensOf } = await import("../chain");
const { changeStrike, maybeSnapshot, snapshotSchedule, strikesOf, takenSnapshots } = await import("../snapshots");
const { lastHoldingRun, runHoldingAccrual } = await import("../holding");
const { seasonBounds, utcDay } = await import("../config");
const { store } = await import("../store");
const { K } = await import("../keys");

const [HOLDER, OTHER, SOLD] = [wallet(0xa1), wallet(0xa2), wallet(0xa3)];
const quiet = { warn: console.warn, log: console.log, info: console.info, error: console.error };

before(plugIn);
after(plugOut);
beforeEach(() => {
  freshStores();
  globalThis.__simpSnapCheckedAt = undefined;
  // token 421 is the holder's only one
  chain.reset((id) => (id === 421 ? HOLDER : OTHER));
  console.warn = console.log = console.info = () => {};
});
afterEach(() => void Object.assign(console, quiet));

describe("the list of owners", () => {
  it("comes in one question and names every NFT", async () => {
    const map = await ownerMap({ fresh: true });
    assert.deepEqual(chain.asked, [422]);
    assert.deepEqual(map[HOLDER], [421]);
    assert.equal(Object.values(map).flat().length, 421);
  });

  it("is still given when the database can't keep a copy", async (t) => {
    t.mock.method(store(), "set", async () => Promise.reject(new Error("refused")));
    assert.deepEqual((await ownerMap({ fresh: true }))[HOLDER], [421]);
  });

  it("is refused when one NFT is missing, and nothing of it is kept", async () => {
    chain.silent.add(421);
    await assert.rejects(ownerMap({ fresh: true }), /420 of 421/);
    await assert.rejects(tokensOf(HOLDER), (e: { status?: number }) => e.status === 503);
    assert.equal(await store().get(K.owners()), null);
  });

  it("is still whole after an NFT was burned", async () => {
    chain.owners.delete(7);
    assert.equal(Object.values(await ownerMap({ fresh: true })).flat().length, 420);
    assert.deepEqual(await tokensOf(HOLDER), [421]);
  });

  it("is asked once for everybody who waits; `fresh` asks for itself", async () => {
    await Promise.all(Array.from({ length: 20 }, () => tokensOf(HOLDER)));
    assert.equal(chain.asked.length, 1);
    await ownerMap({ fresh: true });
    assert.equal(chain.asked.length, 2);
  });

  it("isn't asked again at once after a failure, but within half a minute", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    chain.silent.add(1);
    for (let i = 0; i < 10; i++) await assert.rejects(tokensOf(HOLDER));
    assert.equal(chain.asked.length, 1);
    chain.silent.clear();
    t.mock.timers.tick(30_000);
    assert.deepEqual(await tokensOf(HOLDER), [421]);
  });
});

describe("a snapshot", () => {
  const season = 1;
  const due = (t: { mock: { timers: { enable(o: unknown): void } } }) => {
    // just after the first snapshot time of season 1
    const at = snapshotSchedule(season)![0] + 1000;
    t.mock.timers.enable({ apis: ["Date"], now: at });
    return at;
  };

  it("strikes nobody when the chain names only a part, and is taken at the next visit", async (t) => {
    due(t);
    await store().zincrby(K.nftDays(season), 3, HOLDER);
    await store().zincrby(K.nftDays(season), 3, SOLD);
    chain.silent.add(421);
    await assert.rejects(maybeSnapshot({ force: true }));
    assert.deepEqual(await store().smembers(K.holdOut(season)), []);
    assert.equal((await takenSnapshots(season)).length, 0);

    chain.silent.clear();
    assert.equal((await maybeSnapshot({ force: true })).length, 1);
    assert.deepEqual(await store().smembers(K.holdOut(season)), [SOLD]);
    assert.equal((await takenSnapshots(season))[0].tokens, 421);
  });

  it("shows when a wallet was struck, and an admin can take it off the list and put it back", async (t) => {
    const at = due(t);
    await store().zincrby(K.nftDays(season), 3, SOLD);
    await maybeSnapshot({ force: true });
    let [s] = await strikesOf(SOLD);
    assert.deepEqual([s.season, s.struck, s.settled, s.missed, s.changed], [1, true, false, [{ index: 1, takenAt: at, tokens: 421 }], null]);

    await changeStrike("clear", SOLD, OTHER);
    [s] = await strikesOf(SOLD);
    assert.equal(s.struck, false);
    assert.equal(s.missed.length, 1);
    assert.deepEqual(s.changed, { action: "clear", address: SOLD, season, at, by: OTHER });
    assert.equal(await store().zscore(K.nftDays(season), SOLD), 3);
    await assert.rejects(changeStrike("clear", SOLD, OTHER), /isn't on/);

    await changeStrike("undo_clear", SOLD, OTHER);
    assert.equal((await strikesOf(SOLD))[0].struck, true);
    // only what an admin took off can be put on
    await assert.rejects(changeStrike("undo_clear", SOLD, OTHER), /no cleared strike/);
    await assert.rejects(changeStrike("undo_clear", HOLDER, OTHER), /no cleared strike/);
  });

  it("the list of a settled season stays as it is", async (t) => {
    due(t);
    await store().saddEach(K.holdOut(season), [SOLD]);
    await store().set(K.settle(season), { season });
    await assert.rejects(changeStrike("clear", SOLD, OTHER), /already settled/);
    assert.equal(await store().sismember(K.holdOut(season), SOLD), true);
  });
});

describe("the nightly count", () => {
  it("counts nobody when the chain names only a part, leaves no record, and counts all when started again", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: seasonBounds(1).start + 3_600_000 });
    chain.silent.add(5);
    await assert.rejects(runHoldingAccrual());
    assert.equal(await store().num(K.nftDaysTotal(1)), 0);
    assert.equal(await lastHoldingRun(), null);
    chain.silent.clear();
    const run = await runHoldingAccrual();
    assert.deepEqual([run.day, run.tokensCounted, run.errors], [utcDay(), 421, []]);
    assert.equal((await runHoldingAccrual()).tokensCounted, 0);
  });
});

describe("the secret behind the snapshot times", () => {
  it("another one standing in is said once, without its value, and gives the same times", () => {
    const names = ["NODE_ENV", "POINTS_SNAPSHOT_SECRET", "CRON_SECRET", "SESSION_SECRET"] as const;
    const env = process.env as Record<string, string | undefined>;
    const old = names.map((n) => env[n]);
    const said: string[] = [];
    console.warn = (...a: unknown[]) => void said.push(a.join(" "));
    try {
      delete env.POINTS_SNAPSHOT_SECRET;
      env.NODE_ENV = "production";
      env.CRON_SECRET = "a-stand-in-for-tests-only";
      const times = snapshotSchedule(1);
      snapshotSchedule(2);
      assert.equal(said.length, 1);
      assert.match(said[0], /POINTS_SNAPSHOT_SECRET/);
      assert.ok(!said[0].includes(env.CRON_SECRET));
      env.POINTS_SNAPSHOT_SECRET = env.CRON_SECRET;
      assert.deepEqual(snapshotSchedule(1), times);
    } finally {
      names.forEach((n, i) => (old[i] === undefined ? delete env[n] : (env[n] = old[i])));
    }
  });
});
