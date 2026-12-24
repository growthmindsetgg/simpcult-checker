import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { BET_STEPS } from "../../config";
import {
  BOT_MAX,
  BOT_MIN,
  BOT_NAMES,
  LIVE,
  LIVE_GAMES,
  betMsOf,
  botBets,
  botName,
  derbyV4Slot,
  isDerbyV4,
  liveLineup,
  showMaxOf,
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
        assert.equal(a.lockAt - a.openAt, betMsOf(g, k));
        assert.ok(a.lockAt + showMaxOf(g, k) + 10_000 <= a.closeAt, "the result stays up at least 10 s");
        assert.ok(betMsOf(g, k) > LIVE.clientGraceMs + 60_000, "a real betting window");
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
        assert.equal(phaseAt(s, s.lockAt + showMaxOf(g, k) - 1), "showing");
        assert.equal(phaseAt(s, s.lockAt + showMaxOf(g, k)), "result");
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
        shows.push([s.lockAt, s.lockAt + showMaxOf(g, k), g]);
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
      assert.equal(open, betMsOf(g, slotAt(g, LIVE.epoch)));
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

describe("live schedule: the Derby's v4 handover and the v4 cycle", () => {
  const D = "molandak-race" as const;
  const K = derbyV4Slot;
  it("the cutover is a whole Derby round, after the v3 rounds already shown", () => {
    assert.ok(Number.isInteger(K) && K > 0);
    assert.ok(!isDerbyV4(D, K - 1) && isDerbyV4(D, K));
    assert.ok(slotInfo(D, K).lockAt >= LIVE.derbyV4.at && slotInfo(D, K - 1).lockAt < LIVE.derbyV4.at + LIVE.cycleMs);
    for (const g of ["chog-fight", "moncock-fight"] as const) assert.ok(!isDerbyV4(g, K + 5), "fights never change");
  });

  it("every ms across the handover belongs to exactly one Derby round, in order, with no gap or overlap", () => {
    assert.equal(slotInfo(D, K - 1).closeAt, slotInfo(D, K).openAt);
    assert.ok(slotInfo(D, K - 1).lockAt + showMaxOf(D, K - 1) + 10_000 <= slotInfo(D, K - 1).closeAt, "the last v3 result stays up 10 s");
    let prev = slotAt(D, slotInfo(D, K - 3).openAt);
    for (let t = slotInfo(D, K - 3).openAt; t < slotInfo(D, K + 3).closeAt; t += 50) {
      const s = slotAt(D, t);
      const i = slotInfo(D, s);
      assert.ok(i.openAt <= t && t < i.closeAt, `t=${t - LIVE.epoch}: round ${s} [${i.openAt - LIVE.epoch}, ${i.closeAt - LIVE.epoch})`);
      assert.ok(s === prev || s === prev + 1, "rounds go one by one");
      prev = s;
    }
    for (const k of [K - 2, K - 1, K, K + 1, K + 400]) {
      const s = slotInfo(D, k);
      assert.equal(slotAt(D, s.openAt), k);
      assert.equal(slotAt(D, s.openAt - 1), k - 1);
      assert.equal(slotAt(D, s.closeAt - 1), k);
      assert.equal(phaseAt(s, s.lockAt + showMaxOf(D, k) - 1), "showing");
      assert.equal(phaseAt(s, s.lockAt + showMaxOf(D, k)), "result");
    }
  });

  it("v4 rounds: a round every 5 minutes, the gates at 1:54, 232 s of betting, the result up ≥ 10 s", () => {
    for (let k = K; k < K + 300; k++) {
      const a = slotInfo(D, k);
      const b = slotInfo(D, k + 1);
      assert.equal(b.lockAt - a.lockAt, LIVE.cycleMs);
      assert.equal(a.closeAt, b.openAt);
      assert.equal((a.lockAt - LIVE.epoch) % LIVE.cycleMs, LIVE.derbyV4.lockOffsetMs);
      assert.equal(a.lockAt - a.openAt, LIVE.derbyV4.betMs);
      assert.ok(a.lockAt + showMaxOf(D, k) + 10_000 <= a.closeAt);
    }
  });

  // a few whole cycles well inside the v4 era
  const V_FROM = slotInfo("chog-fight", K + 10).lockAt;
  const V_TO = V_FROM + 4 * LIVE.cycleMs;
  it("v4 cycle: never two shows at once, at least 3.5 s between shows", () => {
    for (let t = V_FROM; t < V_TO; t += STEP) assert.ok(showing(t).length <= 1, `two shows at ${(t - V_FROM) % LIVE.cycleMs} ms`);
    const shows: [number, number, LiveGame][] = [];
    for (const g of LIVE_GAMES) {
      const k0 = slotAt(g, V_FROM);
      for (let k = k0 - 1; k <= k0 + 4; k++) {
        const s = slotInfo(g, k);
        shows.push([s.lockAt, s.lockAt + showMaxOf(g, k), g]);
      }
    }
    shows.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < shows.length; i++) assert.ok(shows[i][0] - shows[i - 1][1] >= 3_500, `${shows[i - 1][2]} → ${shows[i][2]}: ${shows[i][0] - shows[i - 1][1]} ms`);
  });

  it("v4 cycle: at every moment at least one game takes bets; during a show, at most one game sits out, for ≤ 12 s", () => {
    for (let t = V_FROM; t < V_TO; t += STEP) {
      const open = roundsAt(t).filter((r) => phaseAt(r, t) === "betting" && t < r.lockAt - LIVE.clientGraceMs);
      assert.ok(open.length >= 1, `nothing to bet on at ${(t - V_FROM) % LIVE.cycleMs} ms`);
      const on = showing(t)[0];
      if (!on) continue;
      const closed = roundsAt(t).filter((r) => r.game !== on.game && !open.some((o) => o.game === r.game));
      assert.ok(closed.length <= 1, `${closed.map((r) => r.game)} closed during the ${on.game} show`);
      if (closed.length) assert.ok(t - on.lockAt < 12_000, `${closed[0].game} closed ${t - on.lockAt} ms into the ${on.game} show`);
    }
  });
});

describe("live bots (the house crowd)", () => {
  it("distinct one-word names, never a wallet's", () => {
    const all = new Set(BOT_NAMES.map((_, i) => botName(i)));
    assert.equal(all.size, BOT_NAMES.length);
    assert.ok(all.size >= 3 * BOT_MAX);
    for (const n of all) assert.match(n, /^[A-Z][a-z]+$/);
  });
  for (const g of LIVE_GAMES)
    for (const era of ["v3", "v4"] as const)
      it(`${g} (${era}): the crowd's bets are a pure function of the round hash, 22–48 of them, mostly 30–40, legal and inside the betting window`, () => {
        const sizes = new Set<number>();
        let usual = 0;
        let addressed = 0;
        let seen = 0;
        for (let i = 0; i < 300; i++) {
          const hash = createHash("sha256").update(`bots-${g}-${i}`).digest("hex");
          const slot = era === "v3" ? 100 : derbyV4Slot + 100;
          const L = liveLineup(g, slot, hash);
          const bets = botBets(hash, L, slot);
          assert.deepEqual(botBets(hash, L, slot), bets);
          assert.ok(bets.length >= BOT_MIN && bets.length <= BOT_MAX);
          sizes.add(bets.length);
          if (bets.length >= 30 && bets.length <= 40) usual++;
          assert.equal(new Set(bets.map((b) => b.bot)).size, bets.length, "one bet each");
          assert.equal(new Set(bets.map((b) => b.name)).size, bets.length, "distinct names");
          const wallets = bets.filter((b) => b.name.startsWith("0x"));
          assert.ok(wallets.length >= 3 && wallets.length <= bets.length - 3, `a mix, not ${wallets.length} of ${bets.length}`);
          for (const b of wallets) assert.match(b.name, /^0x[0-9a-f]{4}…[0-9a-f]{4}$/);
          for (const b of bets) if (!b.name.startsWith("0x")) assert.equal(b.name, botName(Number(b.bot.slice(6))));
          addressed += wallets.length;
          seen += bets.length;
          for (const b of bets) {
            assert.ok(!/bot|ai\b|cpu|computer/i.test(b.name), b.name);
            assert.ok(Number.isInteger(b.pick) && b.pick >= 0 && b.pick < L.entrants.length);
            assert.ok((BET_STEPS as readonly number[]).includes(b.stake));
            assert.ok(b.at >= 0 && b.at < betMsOf(g, slot) - LIVE.clientGraceMs, `crowd bet at ${b.at}`);
          }
          bets.forEach((b, k) => k && assert.ok(b.at >= bets[k - 1].at, "in arrival order"));
        }
        assert.ok(Math.abs(addressed / seen - 0.5) < 0.03, `${addressed} of ${seen} go by a wallet-style name`);
        assert.ok(usual > 180 && usual < 255, `${usual} of 300 rooms with 30–40`);
        assert.ok(Math.min(...sizes) < 30 && Math.max(...sizes) > 40 && sizes.size >= 15, `room sizes seen: ${[...sizes].sort((a, b) => a - b)}`);
      });
});
