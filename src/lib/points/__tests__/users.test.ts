import test from "node:test";
import assert from "node:assert/strict";
import "@/lib/server/__tests__/harness";

const { userStats, weekOf, isDay, addDays } = await import("@/lib/points/usermath");
const { mark, usersIn } = await import("@/lib/points/users");
const { store } = await import("@/lib/points/store");
const { K } = await import("@/lib/points/keys");

const m = (day: string, wallet: string, kind: "active" | "seen" = "active") => ({ day, wallet, kind });
const pick = (r: { unique: number; repeat: number; first: number; signedIn: number | null }) => [r.unique, r.repeat, r.first, r.signedIn];

test("unique, repeat and first-day users, by day, week and range", () => {
  // 14 December 2026 is a Monday
  const marks = [m("2026-12-14", "a"), m("2026-12-14", "b"), m("2026-12-15", "a"), m("2026-12-15", "a"), m("2026-12-16", "c"), m("2026-12-21", "b"), m("2026-12-21", "d"), m("2026-12-21", "e", "seen")];
  const s = userStats(marks, { from: "2026-12-14", to: "2026-12-21", today: "2026-12-21", since: "2026-12-21" });
  assert.deepEqual(s.days.map(pick), [[2, 0, 2, null], [1, 1, 0, null], [1, 0, 1, null], [0, 0, 0, null], [0, 0, 0, null], [0, 0, 0, null], [0, 0, 0, null], [2, 1, 1, 3]]);
  assert.deepEqual(s.weeks.map((w) => [w.from, w.to, ...pick(w)]), [["2026-12-14", "2026-12-20", 3, 1, 2, null], ["2026-12-21", "2026-12-21", 2, 1, 1, 3]]);
  assert.deepEqual(pick(s.range), [4, 2, 2, null], "counted once each, not summed over days");
  assert.deepEqual(pick(s.allTime), [4, 2, 2, null]);
  // a narrower range still knows who had been here before it
  const day = userStats(marks, { from: "2026-12-21", to: "2026-12-21", today: "2026-12-21", since: "2026-12-21" });
  assert.deepEqual(pick(day.range), [2, 1, 1, 3]);
  assert.equal(day.allTime.unique, 4);
});

test("ranges are clipped to the recorded days, and an empty record is all zeros", () => {
  const s = userStats([m("2026-12-20", "a"), m("2026-12-25", "z")], { from: "2020-01-01", to: "2030-01-01", today: "2026-12-22", since: "2026-12-23" });
  assert.deepEqual([s.from, s.to, s.days.length, s.allTime.unique], ["2026-12-20", "2026-12-22", 3, 1]);
  const none = userStats([], { from: "2026-12-16", to: "2026-12-22", today: "2026-12-22", since: "2026-12-23" });
  assert.deepEqual([none.days.length, none.allTime.unique], [1, 0]);
});

test("weeks start on Monday, and only real dates pass", () => {
  assert.deepEqual(["2026-12-20", "2026-12-21", "2026-12-27"].map(weekOf), ["2026-12-14", "2026-12-21", "2026-12-21"]);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  for (const d of ["2026-02-30", "2026-13-01", "2026-1-1", "", null, "2026-12-22T00:00"]) assert.equal(isDay(d), false);
  assert.equal(isDay("2026-12-22"), true);
});

test("history comes from check-in receipts once; marks are added to it, once a day each", async () => {
  const now = Date.UTC(2026, 11, 22, 10);
  const [a, b, c] = ["a", "b", "c"].map((x) => `0x${x.repeat(40)}`);
  const s = store();
  for (const w of [a, b]) await s.zadd(K.lb(1), 100, w);
  for (const [w, d] of [[a, "2026-11-27"], [a, "2026-12-20"], [b, "2026-12-22"]]) await s.set(K.ref("e", w, `checkin:${d}`), { x: 1 });
  await mark(b, "active", now);
  await mark(c.toUpperCase().replace("0X", "0x"), "seen", now);
  await mark(c, "seen", now);
  const r = await usersIn({ from: "2026-11-27" }, now);
  assert.deepEqual([r.start, r.since, r.days.length], ["2026-11-27", "2026-12-23", 26]);
  assert.deepEqual(pick(r.allTime), [2, 1, 1, null]);
  assert.equal(r.days.at(-1)!.unique, 1);
  assert.equal((await s.smembers(K.userDays("2026-12"))).length, 3);
  // the receipts are read once only: a later one is the marks' job
  await s.set(K.ref("e", a, "checkin:2026-12-21"), { x: 1 });
  globalThis.__simpMemo?.clear();
  assert.equal((await usersIn({ from: "2026-12-21", to: "2026-12-21" }, now)).range.unique, 0);
});
