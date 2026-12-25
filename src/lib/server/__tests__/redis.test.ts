import test from "node:test";
import assert from "node:assert/strict";

/** The one database client: which database it takes, what a preview copy may do, what an error says. */
const { redis, mirrorRedis, switchedOn } = await import("../redis");
const { isLimitError } = await import("../usage");

const NAMES = ["POINTS_DB", "SIMPDB_KV_REST_API", "UPSTASH_REDIS_REST"].flatMap((n) => [`${n}_URL`, `${n}_TOKEN`]);
const [OURS, SECOND] = [
  { POINTS_DB_URL: "http://ours.test", POINTS_DB_TOKEN: "ours-token" },
  { SIMPDB_KV_REST_API_URL: "http://second.test", SIMPDB_KV_REST_API_TOKEN: "second-token" },
];

/** runs `fn` with these settings and nothing else set: what was asked for, and what the log said */
async function site(env: Record<string, string>, fn: () => unknown, answer: (cmds: unknown) => unknown = (c) => (Array.isArray((c as unknown[])[0]) ? (c as unknown[]).map(() => ({ result: 1 })) : { result: 1 })) {
  const names = [...NAMES, "VERCEL_ENV", "PREVIEW_WRITES", "POINTS_PAUSED"];
  const before = names.map((k) => process.env[k]);
  const [realFetch, realError] = [globalThis.fetch, console.error];
  const asked: { host: string; body: unknown }[] = [];
  const said: string[] = [];
  for (const k of names) delete process.env[k];
  Object.assign(process.env, env);
  globalThis.__simpRedis = undefined;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body));
    asked.push({ host: new URL(String(url)).host, body });
    const out = answer(body) as object;
    return new Response(JSON.stringify(out), { status: "error" in out ? 400 : 200 });
  }) as typeof fetch;
  console.error = (...a: unknown[]) => void said.push(a.join(" "));
  try {
    await fn();
  } finally {
    globalThis.__simpRedis = undefined;
    globalThis.fetch = realFetch;
    console.error = realError;
    names.forEach((k, i) => (before[i] === undefined ? delete process.env[k] : (process.env[k] = before[i])));
  }
  return { asked, said };
}

test("the first database that is set is the live one, the next is the mirror", async () => {
  const { asked, said } = await site({ ...OURS, ...SECOND }, async () => {
    await redis()!.get("a");
    await mirrorRedis()!.get("a");
  });
  assert.deepEqual(asked.map((a) => a.host), ["ours.test", "second.test"]);
  assert.deepEqual(said, []);
  await site(SECOND, () => {
    assert.ok(redis(), "with ours taken away the second one is live again");
    assert.equal(mirrorRedis(), null);
  });
  await site({}, () => {
    assert.equal(redis(), null);
    assert.equal(mirrorRedis(), null);
  });
});

test("half a setting: no database, no other one in its place, and one line in the log without a value", async () => {
  const { asked, said } = await site({ POINTS_DB_URL: OURS.POINTS_DB_URL, ...SECOND }, () => {
    assert.equal(redis(), null);
    assert.equal(redis(), null);
    assert.equal(mirrorRedis(), null);
  });
  assert.deepEqual(asked, []);
  assert.equal(said.length, 1);
  assert.match(said[0], /POINTS_DB_TOKEN is missing/);
  assert.doesNotMatch(said[0], /ours\.test|second-token/);
  await site({ ...OURS, SIMPDB_KV_REST_API_TOKEN: "second-token" }, () => {
    assert.ok(redis(), "half of a later one doesn't stop the live one");
    assert.equal(mirrorRedis(), null);
  });
});

test("a preview copy looks and changes nothing, unless it is allowed to", async () => {
  const refused = (p: Promise<unknown>) => assert.rejects(p, (e: Error & { code?: string }) => e.code === "storage-unconfigured");
  const both = { ...OURS, ...SECOND };
  const { asked } = await site({ ...both, VERCEL_ENV: "preview" }, async () => {
    const r = redis()!;
    await r.get("bal:a");
    await r.zscore("lb:1", "a");
    await r.incr("rl:x:1:2");
    await r.expire("rlk:x:1:2", 9);
    await r.set("nonce:used:ab", 1, { nx: true, ex: 900 }); // so signing in works there too
    const reads = r.pipeline();
    reads.get("bal:a");
    reads.hgetall("stats");
    await reads.exec();
    await refused(r.set("bal:a", 1));
    await refused(r.eval("return 1", ["bal:a"], []));
    const mixed = r.pipeline();
    mixed.get("bal:a");
    mixed.incrby("bal:a", 5);
    await refused(mixed.exec());
    await refused(mirrorRedis()!.set("copy", 1));
  });
  assert.equal(asked.length, 6, "a refused command never leaves the server");
  const open: Record<string, string>[] = [{ VERCEL_ENV: "preview", PREVIEW_WRITES: "1" }, { VERCEL_ENV: "production" }, {}];
  for (const env of open)
    assert.equal((await site({ ...both, ...env }, () => redis()!.set("bal:a", 1))).asked.length, 1);
});

test("a switch is on with 1, true, yes or on, however it is written, and off with anything else", async () => {
  for (const yes of ["1", "true", "True", "YES", " on "]) assert.equal(switchedOn(yes), true, yes);
  for (const no of [undefined, "", "0", "false", "no", "off", "10", "onward"]) assert.equal(switchedOn(no), false, no);
  const get = () => redis()!.get("bal:a");
  const stopped = await site({ ...OURS, POINTS_PAUSED: "true" }, () => assert.rejects(get(), (e) => isLimitError(e)));
  assert.equal(stopped.asked.length, 0, "while Points are paused nothing reaches the database");
  assert.equal((await site({ ...OURS, POINTS_PAUSED: "0" }, get)).asked.length, 1);
});

test("an error keeps the database's words and leaves the command out", async () => {
  const told = async (words: string) => {
    let e: Error | undefined;
    await site(OURS, () => assert.rejects(redis()!.set("tg:somebody", "a private value"), (x: Error) => !!(e = x)), () => ({ error: words }));
    return e!;
  };
  const e = await told("ERR value is not an integer");
  assert.match(e.message, /ERR value is not an integer$/);
  assert.doesNotMatch(`${e.message} ${e.stack}`, /somebody|private value/);
  assert.equal(isLimitError(await told("ERR max requests limit exceeded. Limit: 5, Usage: 5")), true, "the monthly limit is still recognised");
});
