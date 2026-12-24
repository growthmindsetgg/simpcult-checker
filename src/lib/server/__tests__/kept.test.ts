import assert from "node:assert/strict";
import { test } from "node:test";
import { kept } from "../kept";

const setup = (source: () => Promise<string>) => {
  const s = { t: 1_000_000, asked: 0 };
  const get = kept(() => (s.asked++, source()), { fresh: 100, stale: 1000, retry: 50 }, () => s.t);
  return { s, get };
};

test("many visitors cost one request, and none while the answer is fresh", async () => {
  const { s, get } = setup(async () => "a");
  const all = await Promise.all(Array.from({ length: 20 }, get));
  assert.ok(all.every((x) => x?.value === "a"));
  s.t += 99;
  await get();
  assert.equal(s.asked, 1);
  s.t += 1;
  await get();
  assert.equal(s.asked, 2);
});

test("a failing source: the last good answer stands with its own time, then runs out", async (t) => {
  t.mock.method(console, "warn", () => {});
  let up = true;
  const { s, get } = setup(async () => {
    if (!up) throw new Error("down");
    return "good";
  });
  const first = s.t;
  await get();
  up = false;
  s.t += 200;
  assert.deepEqual(await get(), { at: first, value: "good" });
  s.t += 49;
  await get();
  assert.equal(s.asked, 2, "not asked again right after a failure");
  s.t += 1;
  await get();
  assert.equal(s.asked, 3);
  s.t = first + 1000;
  assert.equal(await get(), null, "too old to show");
  up = true;
  s.t += 50;
  assert.equal((await get())?.value, "good", "and back by itself");
});

test("a source that never worked gives null, not an error", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { get } = setup(async () => Promise.reject(new Error("no")));
  assert.equal(await get(), null);
});

test("a source that hangs doesn't hold up visitors while there is a good answer", async (t) => {
  let hang = false;
  const { s, get } = setup(() => (hang ? new Promise(() => {}) : Promise.resolve("good")));
  await get();
  hang = true;
  s.t += 200;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waiting = get();
  t.mock.timers.tick(5000);
  assert.equal((await waiting)?.value, "good");
});
