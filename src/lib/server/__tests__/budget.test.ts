import test from "node:test";
import assert from "node:assert/strict";
import { DAILY_LIMIT, DEFAULT_CONFIG, FREE_LIMIT, MIN_RESERVE, budget, restingMessage, type Day, type UsageConfig } from "../budget";

const at = (day: string, h = 12) => Date.parse(`${day}T00:00:00Z`) + h * 3_600_000;
const day = (d: string, games: number, points = 0): Day => ({ day: d, games, points, other: 0, total: games + points });
const cfg = (p: Partial<UsageConfig> = {}): UsageConfig => ({ ...DEFAULT_CONFIG, ...p });

test("budget: a full month at any demand can't reach the plan's limit", () => {
  // games want far more than there is, every day; essentials use 3,000 a day whatever happens
  const days: Day[] = [];
  for (let i = 1; i <= 31; i++) {
    const d = `2027-01-${String(i).padStart(2, "0")}`;
    days.push(day(d, 0, 3_000));
    const row = days[days.length - 1];
    for (let k = 0; k < 4_000; k++) {
      if (budget(days, cfg(), at(d)).gamesResting) break;
      row.games += 50;
      row.total += 50;
    }
  }
  const b = budget(days, cfg(), at("2027-01-31", 23));
  assert.ok(b.used <= FREE_LIMIT - MIN_RESERVE + 5_000, `${b.used}`);
  assert.ok(b.used > FREE_LIMIT * 0.8, "and the budget is really used, not hoarded");
});

test("budget: the games rest at today's share and open again after 00:00 UTC", () => {
  const share = budget([], cfg(), at("2027-01-01")).todayShare!;
  assert.equal(share, Math.floor((FREE_LIMIT - MIN_RESERVE) / 31));
  const used = [day("2027-01-01", share)];
  assert.equal(budget(used, cfg(), at("2027-01-01")).why, "share");
  assert.equal(budget(used, cfg(), at("2027-01-02", 0)).gamesResting, false);
});

test("budget: the last day's reserve is for the essentials only, even when the owner opened the games", () => {
  const b = budget([day("2027-01-10", FREE_LIMIT - MIN_RESERVE)], cfg({ games: "open" }), at("2027-01-11"));
  assert.equal(b.why, "reserve");
  assert.equal(b.level, "saver");
  assert.ok(b.remaining! >= MIN_RESERVE);
  assert.ok(MIN_RESERVE > FREE_LIMIT / 31, "at least one even day of the whole plan");
});

test("budget: the owner's figure from Upstash replaces the meter's, and counting goes on from it", () => {
  const c = cfg({ calib: { month: "2027-01", used: 300_000, metered: 100_000, at: 0 } });
  assert.equal(budget([day("2027-01-05", 110_000)], c, at("2027-01-05")).used, 310_000);
  assert.equal(budget([day("2027-02-01", 500)], c, at("2027-02-01")).used, 500, "a new month starts at zero");
});

test("budget: no cap means the games never rest, unless the owner closes them", () => {
  const d = [day("2027-01-05", 9_000_000)];
  assert.equal(budget(d, cfg({ limit: null }), at("2027-01-05")).gamesResting, false);
  assert.equal(budget(d, cfg({ limit: null, games: "closed" }), at("2027-01-05")).why, "owner");
});

test("budget: on Cloudflare the day is the plan: games rest with a quarter left, and midnight starts it again", () => {
  const c = cfg({ per: "day", limit: DAILY_LIMIT });
  const full = [day("2027-01-05", 900_000), day("2027-01-06", DAILY_LIMIT - MIN_RESERVE)];
  const b = budget(full, c, at("2027-01-06"));
  assert.equal(b.why, "share");
  assert.equal(b.remaining, MIN_RESERVE);
  assert.equal(b.resetsAt, at("2027-01-07", 0));
  assert.match(restingMessage(b), /until 00:00 UTC/);
  const next = budget(full, c, at("2027-01-07", 0));
  assert.equal(next.gamesResting, false);
  assert.equal(next.used, 0, "yesterday and the rest of the month don't count");
  const open = budget(full, { ...c, games: "open" }, at("2027-01-06"));
  assert.equal(open.why, "reserve", "the reserve holds even when the owner opened the games");
  assert.match(restingMessage(open), /until 00:00 UTC/);
  const over = budget([day("2027-01-06", DAILY_LIMIT + 40_000)], c, at("2027-01-06"));
  assert.equal(over.level, "over");
  assert.equal(over.todayShare, DAILY_LIMIT - MIN_RESERVE, "the share doesn't grow with what was used over it");
});
