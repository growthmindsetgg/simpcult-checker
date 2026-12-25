import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BET_STEPS as SLOT_STEPS } from "../../slot/config";
import { BET_STEPS as BJ_STEPS } from "../../blackjack/config";
import { MIN_BET as ROULETTE_MIN, MAX_TOTAL as ROULETTE_MAX } from "../../roulette/config";
import { BOTS } from "../../arena/live/schedule";
import { BUCKET, STAKES, hue, playAt, recent, type SoloGame } from "../plays";

const GAMES: SoloGame[] = ["slot", "roulette", "blackjack"];
const T0 = Date.UTC(2026, 11, 18, 12, 0, 0);

describe("solo-table bots", () => {
  it("bot stakes are stakes a real player could place", () => {
    for (const s of STAKES.slot) assert.ok(SLOT_STEPS.includes(s), `slot ${s}`);
    for (const s of STAKES.blackjack) assert.ok(BJ_STEPS.includes(s), `blackjack ${s}`);
    for (const s of STAKES.roulette) assert.ok(s >= ROULETTE_MIN && s <= ROULETTE_MAX && s % 10 === 0, `roulette ${s}`);
  });

  for (const game of GAMES)
    it(`${game}: every play is a pure function of the clock, in its bucket, with a consistent result`, () => {
      let plays = 0;
      let addressed = 0;
      for (let k = Math.floor(T0 / BUCKET); k < Math.floor(T0 / BUCKET) + 3000; k++) {
        const p = playAt(game, k);
        assert.deepEqual(playAt(game, k), p);
        if (!p) continue;
        plays++;
        assert.ok(p.at >= k * BUCKET && p.at < (k + 1) * BUCKET);
        assert.ok(STAKES[game].includes(p.stake));
        assert.ok(BOTS.includes(p.bot));
        if (p.name !== p.bot.name) {
          assert.match(p.name, /^0x[0-9a-f]{4}…[0-9a-f]{4}$/);
          addressed++;
        }
        assert.ok(Number.isInteger(p.net) && p.net >= -p.stake, `${game} net ${p.net}`);
        assert.ok(p.text.length > 0 && !/undefined|NaN/.test(p.text));
        if (game === "roulette") {
          const m = /ball on (\d+) (red|black|green)$/.exec(p.text);
          assert.ok(m, p.text);
          const n = Number(m[1]);
          assert.ok(n >= 0 && n <= 36);
          assert.ok([35 * p.stake, p.stake, -p.stake].includes(p.net));
        }
        if (game === "blackjack") assert.ok([Math.round(1.5 * p.stake), p.stake, 0, -p.stake].includes(p.net));
      }
      assert.ok(plays > 1000 && plays < 3000, `${plays} plays in 3000 buckets: some bots sit beats out, most play`);
      assert.ok(addressed / plays > 0.45 && addressed / plays < 0.55, `${addressed} of ${plays} plays under a wallet-style name`);
    });

  for (const game of GAMES)
    it(`${game}: the feed shows the latest plays, newest first, none from the future`, () => {
      for (let t = T0; t < T0 + 600_000; t += 7_777) {
        const feed = recent(game, t, 5);
        assert.deepEqual(recent(game, t, 5), feed, "every visitor sees the same feed");
        assert.equal(feed.length, 5);
        feed.forEach((p, i) => {
          assert.ok(p.at <= t);
          if (i) assert.ok(p.at < feed[i - 1].at);
        });
        assert.equal(new Set(feed.map((p) => `${p.at}-${p.bot.id}`)).size, feed.length, "row keys are unique");
      }
    });

  it("each bot has a stable avatar hue", () => {
    for (const b of BOTS) {
      const x = hue(b.id);
      assert.equal(hue(b.id), x);
      assert.ok(Number.isInteger(x) && x >= 0 && x < 360);
    }
  });
});
