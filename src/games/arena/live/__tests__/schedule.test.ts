import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { BET_STEPS } from "../../config";
import { lineupFor } from "../../engine";
import {
  BOTS,
  LIVE,
  LIVE_GAMES,
  botBets,
  featuredGame,
  liveClientSeed,
  liveRoundId,
  onStage,
  phaseAt,
  roundKey,
  roundsAt,
  slotAt,
  slotInfo,
  upcomingLocks,
  type LiveGame,
} from "../schedule";

/** "a ~3 s handover": the most a game may stay closed after another game's show starts */
const HANDOVER_MS = 3_500;
/** the sweeps: a few whole cycles either side of the epoch, every 100 ms */
const STEP = 100;
const FROM = LIVE.epoch - 2 * LIVE.cycleMs;
const TO = LIVE.epoch + 3 * LIVE.cycleMs;

const showing = (now: number) => roundsAt(now).filter((r) => phaseAt(r, now) === "showing");

describe("live schedule: rounds", () => {
  for (const g of LIVE_GAMES)
    it(`${g}: a round every ${LIVE.cycleMs / 60_000} minutes, the show and its result fit before the next opens`, () => {
      for (let k = -300; k < 300; k++) {
        const a = slotInfo(g, k);
        const b = slotInfo(g, k + 1);
        assert.equal(b.lockAt - a.lockAt, LIVE.cycleMs);
        assert.equal(a.closeAt, b.openAt, "no gap and no overlap between a game's rounds");
        assert.equal(a.lockAt - a.openAt, LIVE.betMs[g]);
        assert.ok(a.lockAt + LIVE.showMaxMs[g] + 10_000 <= a.closeAt, "the result stays up at least 10 s");
        assert.ok(LIVE.betMs[g] > LIVE.clientGraceMs + 60_000, "a real betting window");
      }
    });

  for (const g of LIVE_GAMES)
    it(`${g}: slotAt at the boundaries (open, lock, close, before the epoch)`, () => {
      for (const k of [-3, -1, 0, 1, 2, 287, 288, 10_000]) {
        const s = slotInfo(g, k);
        assert.equal(slotAt(g, s.openAt), k, "the first ms of betting belongs to the round");
        assert.equal(slotAt(g, s.openAt - 1), k - 1, "the ms before it is the previous round's result");
        assert.equal(slotAt(g, s.lockAt), k);
        assert.equal(slotAt(g, s.closeAt - 1), k);
        assert.equal(slotAt(g, s.closeAt), k + 1);
        assert.equal(phaseAt(s, s.lockAt - 1), "betting");
        assert.equal(phaseAt(s, s.lockAt), "showing");
        assert.equal(phaseAt(s, s.lockAt + LIVE.showMaxMs[g] - 1), "showing");
        assert.equal(phaseAt(s, s.lockAt + LIVE.showMaxMs[g]), "result");
        assert.equal(phaseAt(s, s.lockAt + 5_000, 4_000), "result", "a known shorter show ends sooner");
      }
    });

  it("ids and seeds name the game and the round", () => {
    assert.equal(liveClientSeed("chog-fight", 12), "live-chog-fight-12");
    assert.equal(liveRoundId("molandak-race", 3), "live-molandak-race-3");
    assert.equal(roundKey("moncock-fight", 7), "moncock-fight:7");
  });
});

describe("live schedule: the three games together", () => {
  it("never two shows at once, and shows are spaced at least 5 s apart", () => {
    for (let t = FROM; t < TO; t += STEP) assert.ok(showing(t).length <= 1, `two shows at ${t - LIVE.epoch} ms`);
    const shows: [number, number, LiveGame][] = [];
    for (const g of LIVE_GAMES)
      for (let k = -2; k <= 3; k++) {
        const s = slotInfo(g, k);
        shows.push([s.lockAt, s.lockAt + LIVE.showMaxMs[g], g]);
      }
    shows.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < shows.length; i++) assert.ok(shows[i][0] - shows[i - 1][1] >= 5_000, `${shows[i - 1][2]} → ${shows[i][2]}`);
  });

  it(`while one show is on, the other two take bets, bar a handover of under ${HANDOVER_MS / 1000} s`, () => {
    let closedMs = 0;
    for (let t = FROM; t < TO; t += STEP) {
      const on = showing(t)[0];
      if (!on) continue;
      for (const r of roundsAt(t)) {
        if (r.game === on.game) continue;
        const open = phaseAt(r, t) === "betting" && t < r.lockAt - LIVE.clientGraceMs;
        if (!open) {
          assert.ok(t - on.lockAt < HANDOVER_MS, `${r.game} closed ${t - on.lockAt} ms into the ${on.game} show`);
          closedMs += STEP;
        }
      }
    }
    const cycles = (TO - FROM) / LIVE.cycleMs;
    assert.ok(closedMs / cycles <= 3 * HANDOVER_MS, `${closedMs / cycles} ms of handover a cycle`);
  });

  it("every game is taking bets for exactly its betting window each cycle", () => {
    for (const g of LIVE_GAMES) {
      let open = 0;
      for (let t = LIVE.epoch; t < LIVE.epoch + LIVE.cycleMs; t += STEP) {
        const s = slotInfo(g, slotAt(g, t));
        if (phaseAt(s, t) === "betting") open += STEP;
      }
      assert.equal(open, LIVE.betMs[g]);
    }
  });

  it("upcomingLocks lists the next shows in order; featuredGame and onStage agree with it", () => {
    for (let t = FROM; t < TO; t += 1_700) {
      const up = upcomingLocks(t, 5);
      assert.equal(up.length, 5);
      up.forEach((s, i) => {
        assert.ok(s.lockAt > t);
        if (i) assert.ok(s.lockAt > up[i - 1].lockAt);
      });
      assert.equal(new Set(up.slice(0, 3).map((s) => s.game)).size, 3, "the next three shows are one of each");
      const next = Math.min(
        ...LIVE_GAMES.map((g) => {
          const s = slotInfo(g, slotAt(g, t));
          return s.lockAt > t ? s.lockAt : slotInfo(g, s.slot + 1).lockAt;
        }),
      );
      assert.equal(up[0].lockAt, next);
      const on = showing(t)[0];
      assert.equal(featuredGame(t), on ? on.game : up[0].game);
      const latest = LIVE_GAMES.map((g) => {
        const s = slotInfo(g, slotAt(g, t));
        return s.lockAt <= t ? s : slotInfo(g, s.slot - 1);
      }).sort((a, b) => b.lockAt - a.lockAt)[0];
      assert.equal(onStage(t), latest.game);
      if (on) assert.equal(onStage(t), on.game, "the show that's on is on stage");
    }
  });
});

describe("live bots", () => {
  for (const g of LIVE_GAMES)
    it(`${g}: bot bets are a pure function of the round hash, legal and inside the betting window`, () => {
      for (let i = 0; i < 300; i++) {
        const hash = createHash("sha256").update(`bots-${g}-${i}`).digest("hex");
        const L = lineupFor(g, hash);
        const bets = botBets(hash, L);
        assert.deepEqual(botBets(hash, L), bets);
        assert.ok(bets.length >= 3 && bets.length <= BOTS.length);
        assert.equal(new Set(bets.map((b) => b.bot)).size, bets.length, "one bet per bot");
        for (const b of bets) {
          assert.ok(BOTS.some((x) => x.id === b.bot && x.name === b.name && x.style === b.style));
          assert.ok(Number.isInteger(b.pick) && b.pick >= 0 && b.pick < L.entrants.length);
          assert.ok((BET_STEPS as readonly number[]).includes(b.stake));
          assert.ok(b.at >= 0 && b.at < LIVE.betMs[g] - LIVE.clientGraceMs, `bot bet at ${b.at}`);
        }
        bets.forEach((b, k) => k && assert.ok(b.at >= bets[k - 1].at, "in arrival order"));
      }
    });
});
