import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { evenFight, walkoutCalls } from "../commentary";
import { fightScript, lineupFor, lineupForDerbyV4, raceScriptV4, settle, winnerFromDigest, type Lineup, type RaceScript } from "../engine";
import { LIVE, LIVE_BETS, cycleAt, cycleMsOf, cycleStart, derbyV5Slot, onStage, phaseAt, restsSlot, showMaxOf, slotAt, slotInfo } from "../live/schedule";
import { raceCues } from "../ui/conductor";
import { showDuration } from "../ui/timeline";
import { CANCEL_STOPS_BEFORE_CLOSE_MS, FOLLOW, betsCloseAt, cancelLeftOf, cancelWindowAt, followGame, liveElsewhere, maxPicksFor, openElsewhere, resultLine, shownPickOf, signedPoints, winFor } from "../ui/liveRules";
import { arenaShow } from "../ui/showStore";
import { billing as fav } from "../ui/three/chog/billing";
import { makeFrame, picksOf, updateFrame } from "../ui/three/molandak/frame";
import { BILLBOARD_NEAR, capOnScreen } from "../ui/three/molandak/layout";
import { boardOrder, feteAt, photoHeld, photoPlanOf, printBands, resultOut } from "../ui/three/molandak/photo";

/**
 * The live room's client rules (ui/liveRules.ts and friends), pure parts only: which runner is
 * "your pick", how long a cancel button lasts, what a win pays, "follow the action", the
 * conductor waiting for a start a moment away, the photo finish held until the judge's call, the
 * Derby's medallions kept a sane size, and Chog's billing agreeing with the walk-out call.
 */
const bytes = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hex = (s: string) => createHash("sha256").update(s).digest("hex");

describe("your pick: a card you only tapped is never treated as backed", () => {
  it("while betting, the tapped card leads only if it's backed or you have no bets yet", () => {
    assert.equal(shownPickOf(3, true, [0, 1, 2]), 0, "backed 0,1,2; tapped 3: your best pick, not 3");
    assert.equal(shownPickOf(2, true, [0]), 0, "backed 0; tapped 2: still 0");
    assert.equal(shownPickOf(1, true, [0, 1]), 1, "tapped a backed card: it leads");
    assert.equal(shownPickOf(4, true, []), 4, "no bets yet: the card you're looking at");
    assert.equal(shownPickOf(-1, true, [2, 0]), 2, "nothing tapped: the one you have most on");
  });
  it("once betting is over the tapped card is ignored: your best pick, or none", () => {
    assert.equal(shownPickOf(3, false, [0]), 0);
    assert.equal(shownPickOf(1, false, []), -1, "cancelled your only bet on 1, card 1 still tapped: no pick in the show");
    assert.equal(shownPickOf(-1, false, []), -1);
  });
  it("the Derby stage marks only runners you back (the lead first when it's one of them)", () => {
    const out: number[] = [];
    assert.deepEqual(picksOf(3, [0, 1, 2], 6, out), [0, 1, 2], "a tapped 4th runner gets no chevron and takes no real pick's place");
    assert.deepEqual(picksOf(2, [0], 6, out), [0]);
    assert.deepEqual(picksOf(1, [], 6, out), [], "a cancelled pick still tapped is not yours");
    assert.deepEqual(picksOf(1, [0, 1], 6, out), [1, 0], "a backed lead pick leads");
    assert.deepEqual(picksOf(2, undefined, 6, out), [2], "a staged show with only `pick`: that one");
    assert.deepEqual(picksOf(7, [0, 9], 6, out), [0], "lanes past the field are dropped");
  });
  it("the frame follows: the auditor's three cases", () => {
    let L = lineupForDerbyV4(hex("p:0"));
    for (let i = 1; L.entrants.length < 5; i++) L = lineupForDerbyV4(hex(`p:${i}`));
    const s = raceScriptV4(bytes("p-s"), 0, L.entrants.length, L.entrants.map((e) => e.style!));
    const f = makeFrame();
    const cases: [number, number[], number[]][] = [
      // what useLiveArena now hands the stage (shownPickOf) for: backed 0,1,2 + tapped 3; backed 0 + tapped 2; cancelled 1
      [shownPickOf(3, false, [0, 1, 2]), [0, 1, 2], [0, 1, 2]],
      [shownPickOf(2, false, [0]), [0], [0]],
      [shownPickOf(1, false, []), [], []],
    ];
    for (const [pick, picks, want] of cases) {
      arenaShow.set({ game: "molandak-race", lineup: L, pick, picks, round: { script: s, winner: s.order[0], startedAt: performance.now() - 5000, speed: 1, won: picks.includes(s.order[0]) } });
      updateFrame(f, 5, 0.016);
      assert.deepEqual(f.picks, want);
      assert.ok(f.pick === -1 || picks.includes(f.pick));
    }
    arenaShow.set({ lineup: null, pick: -1, picks: undefined, round: null });
  });
});

describe("cancel window", () => {
  const lockAt = 1_000_000;
  const placed = (at: number) => ({ status: "placed", n: 0, at });
  it("never shows more than cancelMs, even when the page's clock lags the stake's stamp", () => {
    const at = lockAt - 60_000;
    assert.equal(cancelLeftOf(placed(at), lockAt, at - 900), LIVE_BETS.cancelMs, "a 900 ms lagging tick: 5 s, not 6");
    assert.equal(cancelLeftOf(placed(at), lockAt, at + 2_000), LIVE_BETS.cancelMs - 2_000);
    assert.equal(cancelLeftOf(placed(at), lockAt, at + LIVE_BETS.cancelMs), 0);
  });
  it("ends at the cutoff before the off, and counts down to it", () => {
    const cut = lockAt - LIVE_BETS.cancelCutoffMs;
    assert.equal(cancelLeftOf(placed(cut - 2_000), lockAt, cut - 1_000), 1_000, "near the close: what's left to the cutoff, not the full 4 s");
    assert.equal(cancelLeftOf(placed(cut - 2_000), lockAt, cut), 0);
    assert.equal(cancelLeftOf(placed(cut + 500), lockAt, cut + 600), 0);
  });
  it("only a placed, numbered stake can be cancelled", () => {
    assert.equal(cancelLeftOf({ status: "placing", n: 0, at: lockAt - 60_000 }, lockAt, lockAt - 59_000), 0);
    assert.equal(cancelLeftOf({ status: "placed", at: lockAt - 60_000 }, lockAt, lockAt - 59_000), 0);
  });
  it("a stake placed now: the full window, a shortened one, or none (the copy says so)", () => {
    assert.equal(cancelWindowAt(lockAt, lockAt - 60_000), LIVE_BETS.cancelMs);
    assert.equal(cancelWindowAt(lockAt, lockAt - LIVE_BETS.cancelCutoffMs - 2_000), 2_000);
    assert.equal(cancelWindowAt(lockAt, lockAt - LIVE_BETS.cancelCutoffMs + 1), 0);
    // the page stops taking bets clientGraceMs before the lock; cancels end 3 s before that
    assert.equal(betsCloseAt({ lockAt }), lockAt - LIVE.clientGraceMs);
    assert.equal(CANCEL_STOPS_BEFORE_CLOSE_MS, LIVE_BETS.cancelCutoffMs - LIVE.clientGraceMs);
    assert.ok(CANCEL_STOPS_BEFORE_CLOSE_MS > 0);
  });
});

describe("what a win pays", () => {
  const lineup = {
    game: "chog-fight",
    total: 2,
    entrants: [
      { id: "a", name: "A", weight: 1, multiplier: 1.99, colors: { body: "#000", accent: "#fff" } },
      { id: "b", name: "B", weight: 1, multiplier: 2.4, colors: { body: "#000", accent: "#fff" } },
    ],
  } as unknown as Lineup;
  it("each stake settles on its own: 25 + 25 at ×1.99 pays 98, not 99", () => {
    assert.equal(winFor(lineup, 0, [25, 25]), settle(lineup, 0, 25, 0).win * 2);
    assert.equal(winFor(lineup, 0, [25, 25]), 98);
    assert.equal(winFor(lineup, 1, [100, 250]), 240 + 600);
    assert.equal(winFor(lineup, 1, []), 0);
    assert.equal(winFor(lineup, 5, [100]), 0);
  });
  it("is engine.settle summed, for real lineups and every bet step mix", () => {
    for (let i = 0; i < 60; i++) {
      const L = lineupFor(i % 2 ? "moncock-fight" : "molandak-race", hex(`win:${i}`));
      const stakes = [10, 25, 50, 100, 250].slice(0, 1 + (i % 5));
      for (let p = 0; p < L.entrants.length; p++) assert.equal(winFor(L, p, stakes), stakes.reduce((a, x) => a + settle(L, p, x, p).win, 0));
    }
  });
  it("you can back up to 3, or the whole field when it's smaller", () => {
    assert.equal(maxPicksFor(2), 2);
    assert.equal(maxPicksFor(10), LIVE_BETS.maxPicks);
    assert.equal(maxPicksFor(0), LIVE_BETS.maxPicks);
  });
});

describe("follow the action", () => {
  // a cycle between Derby v4 (its gates at 1:54, Moncock's bell at 2:56) and Derby v5
  const OLD = LIVE.epoch + 1_500 * LIVE.cycleMs;
  // one after Derby v5 (1:50.5 and 3:09)
  const C = cycleStart(derbyV5Slot + 10);
  // and one of the longer rests' six-minute cycles (2:12.5 and 3:40.5)
  const R = cycleStart(restsSlot + 10);
  it("before Derby v5: puts Chog's ring walks on once Moncock's result has had its moment", () => {
    const C = OLD;
    const mon = slotInfo("moncock-fight", slotAt("moncock-fight", C + 200_000));
    const monEnd = mon.lockAt + showMaxOf("moncock-fight", mon.slot);
    assert.equal(followGame(C + 200_000), "moncock-fight", "Moncock's show is on");
    assert.equal(followGame(monEnd - 500), "moncock-fight");
    assert.equal(followGame(monEnd + FOLLOW.resultHoldMs - 100), "moncock-fight", "its result stays up a moment");
    assert.equal(followGame(monEnd + FOLLOW.resultHoldMs + 100), "chog-fight", "then the walk-outs");
    assert.equal(followGame(C + LIVE.cycleMs - 1_000), "chog-fight");
    assert.equal(followGame(C + LIVE.cycleMs + 5_000), "chog-fight", "the bell: Chog is on stage anyway");
    assert.ok(C + LIVE.cycleMs - (monEnd + FOLLOW.resultHoldMs) >= 8_000, "a follower still catches some of the ring walks");
  });
  it("from Derby v5: Moncock's fight and its result fill the time up to Chog's bell, and the ring walks stay on Chog's own tab", () => {
    const mon = slotInfo("moncock-fight", slotAt("moncock-fight", C + 200_000));
    const monEnd = mon.lockAt + showMaxOf("moncock-fight", mon.slot);
    assert.ok(monEnd <= C + LIVE.cycleMs - 500, "its longest show still ends before Chog's bell");
    for (let t = mon.lockAt; t < C + LIVE.cycleMs; t += 100) assert.equal(followGame(t), "moncock-fight", `${t - C} ms`);
    assert.equal(followGame(C + LIVE.cycleMs), "chog-fight", "the bell");
  });
  it("with the longer rests: Moncock's result has its moment, then Chog's bell", () => {
    const mon = slotInfo("moncock-fight", slotAt("moncock-fight", R + 230_000));
    const end = R + LIVE.rests.cycleMs;
    assert.ok(mon.lockAt + showMaxOf("moncock-fight", mon.slot) <= end - 5_000);
    for (let t = mon.lockAt; t < mon.lockAt + showMaxOf("moncock-fight", mon.slot) + FOLLOW.resultHoldMs && t < end; t += 100) assert.equal(followGame(t), "moncock-fight", `${t - R} ms`);
    assert.equal(followGame(end), "chog-fight", "the bell");
  });
  it("the Derby and Moncock Fight take the stage a few seconds early, once the last result has had its moment", () => {
    for (const [c, gates, bell] of [[OLD, 114_000, 176_000], [C, 110_500, 189_000], [R, 132_500, 220_500]]) {
      for (const [at, was, next] of [[c + gates, "chog-fight", "molandak-race"], [c + bell, "molandak-race", "moncock-fight"]] as const) {
        const show = slotInfo(was, slotAt(was, at - 1));
        const cur = show.lockAt > at ? slotInfo(was, show.slot - 1) : show;
        const from = Math.max(at - FOLLOW.preShowMs[next], cur.lockAt + showMaxOf(was, cur.slot) + FOLLOW.resultHoldMs);
        assert.equal(followGame(Math.min(from, at) - 1), was, `${was}'s result until then`);
        assert.equal(followGame(Math.min(from, at)), next);
        assert.equal(followGame(at), next, "the start");
      }
    }
    // with the longer rests there's room for it, even after the longest shows
    assert.equal(followGame(R + 132_500 - 5_500), "molandak-race");
    assert.equal(followGame(R + 220_500 - 5_500), "moncock-fight");
  });
  it("never takes a show off before its result, at any moment of a cycle", () => {
    for (const C0 of [OLD, C, R]) for (let t = C0; t < C0 + cycleMsOf(cycleAt(C0)); t += 250) {
      const on = onStage(t);
      const g = followGame(t);
      if (g === on) continue;
      let cur = slotInfo(on, slotAt(on, t));
      if (cur.lockAt > t) cur = slotInfo(on, cur.slot - 1);
      assert.ok(t >= cur.lockAt + showMaxOf(on, cur.slot) + FOLLOW.resultHoldMs, `cut ${on} at ${t - C0}`);
      const next = slotInfo(g, slotAt(g, t));
      assert.ok(next.lockAt > t && next.lockAt - t <= FOLLOW.preShowMs[g], `${g} on early at ${t - C0}`);
    }
  });
});

describe("conductor", () => {
  // the conductor's sounds, recorded instead of played; a frame every 16 ms
  type Fn = (...a: unknown[]) => unknown;
  const played: string[] = [];
  const saved = new Map<string, Fn>();
  const g = globalThis as unknown as { requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown };
  const rafWas = { req: g.requestAnimationFrame, cancel: g.cancelAnimationFrame };
  let sfx: Record<string, unknown>;
  let conduct: typeof import("../ui/conductor").conduct;
  before(async () => {
    g.requestAnimationFrame = (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 16);
    g.cancelAnimationFrame = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
    sfx = (await import("../ui/sound")).sfx as unknown as Record<string, unknown>;
    conduct = (await import("../ui/conductor")).conduct;
    for (const [k, f] of Object.entries(sfx))
      if (typeof f === "function") {
        saved.set(k, f as Fn);
        sfx[k] = () => void played.push(k);
      }
  });
  after(() => {
    for (const [k, f] of saved) sfx[k] = f;
    g.requestAnimationFrame = rafWas.req;
    g.cancelAnimationFrame = rafWas.cancel;
    arenaShow.set({ round: null, lineup: null });
  });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("waits for a show that starts a moment from now (it used to stop for good: a silent fight)", async () => {
    const s = fightScript(bytes("conduct-wait"), 0);
    played.length = 0;
    arenaShow.set({ game: "chog-fight", lineup: null, pick: -1, round: { script: s, winner: 0, startedAt: performance.now() + 300, speed: 1, won: true } });
    const stop = conduct("chog-fight", s, true);
    await wait(150);
    assert.ok(!played.includes("walkout"), "nothing before the start");
    await wait(450);
    stop();
    assert.ok(played.includes("walkout"), `the show's first cue plays once the clock reaches 0 (played: ${played.join(",")})`);
  });
  it("stops once the round is taken off the stage", async () => {
    const s = fightScript(bytes("conduct-off"), 1);
    played.length = 0;
    arenaShow.set({ game: "chog-fight", round: { script: s, winner: 1, startedAt: performance.now() + 5_000, speed: 1, won: false } });
    const stop = conduct("chog-fight", s, false);
    await wait(60);
    arenaShow.set({ round: null });
    await wait(60);
    assert.ok(played.includes("end"), "it let the crowd settle");
    stop();
  });
  it("your bets arriving mid-show bring the win sting (setWon), once, at its time", async () => {
    const L = lineupForDerbyV4(hex("conduct-won"));
    const winner = winnerFromDigest(bytes("conduct-won-w"), L) ?? 0;
    const s: RaceScript = raceScriptV4(bytes("conduct-won-s"), winner, L.entrants.length, L.entrants.map((e) => e.style!));
    const sting = raceCues(s, true).find((c) => c.name === "win")!;
    played.length = 0;
    // joined 250 ms before the sting, as a spectator (no bets yet)
    arenaShow.set({ game: "molandak-race", lineup: L, round: { script: s, winner: s.order[0], startedAt: performance.now() - (sting.at - 250), speed: 1, won: false } });
    const stop = conduct("molandak-race", s, null);
    await wait(40);
    stop.setWon(true);
    stop.setWon(true);
    await wait(450);
    stop();
    assert.equal(played.filter((k) => k === "win").length, 1);
    assert.ok(!played.includes("lose"));
  });
  it("a sting long past when your bets arrive is left out", async () => {
    const L = lineupForDerbyV4(hex("conduct-late"));
    const s: RaceScript = raceScriptV4(bytes("conduct-late-s"), 0, L.entrants.length, L.entrants.map((e) => e.style!));
    const sting = raceCues(s, false).find((c) => c.name === "lose")!;
    played.length = 0;
    arenaShow.set({ game: "molandak-race", lineup: L, round: { script: s, winner: s.order[0], startedAt: performance.now() - (sting.at + 2_000), speed: 1, won: false } });
    const stop = conduct("molandak-race", s, null);
    await wait(40);
    stop.setWon(false);
    await wait(120);
    stop();
    assert.ok(!played.includes("lose") && !played.includes("win"));
  });
});

describe("Derby photo finish: nothing singles the winner out until the judge's call", () => {
  const photos: { L: Lineup; s: RaceScript }[] = [];
  const plain: { L: Lineup; s: RaceScript }[] = [];
  for (let i = 0; photos.length < 16 && i < 3000; i++) {
    const L = lineupForDerbyV4(hex(`hold:${i}`));
    const w = winnerFromDigest(bytes(`hold-w:${i}`), L) ?? 0;
    const s = raceScriptV4(bytes(`hold-s:${i}`), w, L.entrants.length, L.entrants.map((e) => e.style!));
    if (s.photo) photos.push({ L, s });
    else if (plain.length < 6) plain.push({ L, s });
  }
  it("has photo finishes to check", () => assert.ok(photos.length >= 8));

  it("the board and the tote list the print's runners in lane order, unplaced, from the line to the call", () => {
    const out: number[] = [];
    for (const { L, s } of photos) {
      const p = photoPlanOf(s, s.order[0])!;
      const n = L.entrants.length;
      const truth = [...s.order];
      for (const ms of [p.from - 1, p.from, p.from + 600, p.resolve - 1, p.resolve, p.resolve + 900]) {
        const k = boardOrder(truth, n, p, ms, out);
        assert.deepEqual([...out].sort((a, b) => a - b), [...Array(n).keys()], "every runner once");
        if (photoHeld(p, ms)) {
          assert.equal(k, p.lanes.length);
          assert.deepEqual(out.slice(0, k), [...p.lanes].sort((a, b) => a - b));
          assert.equal(resultOut(p, ms), false);
          assert.equal(feteAt(p, p.from, ms), -1);
        } else {
          assert.equal(k, 0);
          assert.deepEqual(out, truth);
        }
      }
      assert.equal(feteAt(p, p.from, p.resolve + 500), 0.5, "the celebrations count from the call");
    }
  });
  it("the print is drawn in lane order, each band with its true place", () => {
    for (const { s } of photos) {
      const p = photoPlanOf(s, s.order[0])!;
      const b = printBands(p);
      assert.deepEqual(b.map((x) => x.lane), [...p.lanes].sort((a, c) => a - c));
      for (const x of b) assert.equal(p.lanes[x.place], x.lane);
      assert.equal(b.find((x) => x.place === 0)!.lane, s.order[0]);
    }
  });
  it("the frame holds the result (quills, glitter, confetti, the card) until the call; a clear finish isn't held", () => {
    const f = makeFrame();
    for (const { L, s } of photos) {
      const p = photoPlanOf(s, s.order[0])!;
      for (let ms = p.from; ms < p.resolve; ms += 37) {
        arenaShow.set({ game: "molandak-race", lineup: L, pick: s.order[0], picks: [s.order[0]], round: { script: s, winner: s.order[0], startedAt: performance.now() - ms, speed: 1, won: true } });
        updateFrame(f, ms / 1000, 0.016);
        assert.equal(f.called, false, `called at +${ms - p.from} ms`);
        assert.ok(f.fete < 0, "no celebration before the call");
      }
      arenaShow.set({ round: { script: s, winner: s.order[0], startedAt: performance.now() - p.resolve - 400, speed: 1, won: true } });
      updateFrame(f, 1, 0.016);
      assert.equal(f.called, true);
      assert.ok(f.fete > 0.3 && f.fete < 0.5);
    }
    for (const { L, s } of plain) {
      // just before the show ends: the winner is home and celebrating, on the same clock as ever
      arenaShow.set({ game: "molandak-race", lineup: L, round: { script: s, winner: s.order[0], startedAt: performance.now() - (showDuration(s) - 300), speed: 1, won: false } });
      updateFrame(f, 1, 0.016);
      assert.equal(f.called, true, "no photo: nothing to wait for");
      assert.ok(f.celebrate > 0);
      assert.ok(Math.abs(f.fete - f.celebrate) < 0.05);
    }
    arenaShow.set({ lineup: null, pick: -1, picks: undefined, round: null });
  });
});

describe("the other games, from the bar over the stage", () => {
  it("offers a game that takes bets, with time to pick, and never the one on screen", () => {
    const from = Date.UTC(2026, 11, 24);
    let offered = 0;
    let watched = 0;
    for (let now = from; now < from + 40 * 60_000; now += 3_700) {
      for (const game of ["chog-fight", "molandak-race", "moncock-fight"] as const) {
        const next = openElsewhere(game, now);
        if (next) {
          offered++;
          assert.notEqual(next.game, game);
          assert.equal(phaseAt(next, now), "betting");
          assert.ok(betsCloseAt(next) - now > 0);
        }
        const live = liveElsewhere(game, now);
        if (!live) continue;
        watched++;
        assert.notEqual(live.game, game);
        assert.ok(live.lockAt <= now, "its show has started");
        assert.notEqual(liveElsewhere(game, now, { [live.game]: live.slot })?.slot, live.slot, "seen to its end: not live any more");
      }
    }
    assert.ok(offered > 100 && watched > 100, `${offered} offers, ${watched} shows`);
  });
});

describe("your result on the stage", () => {
  const r = (stake: number, win: number, refunded = false) => ({ stake, win, refunded });
  it("says what you're up or down, the stake taken off", () => {
    assert.equal(resultLine(r(200, 545), "points"), "You won +345");
    assert.equal(resultLine(r(1200, 0), "points"), "You lost −1,200");
    assert.equal(resultLine(r(300, 180), "points"), "You lost −120", "one of two picks came in");
    assert.equal(resultLine(r(200, 200), "points"), "You broke even");
    assert.equal(resultLine(r(200, 200, true), "points"), "Your points came back");
    assert.equal(signedPoints(0), "0");
  });
  it("keeps sPoints and points apart, and a guest's points pretend", () => {
    assert.equal(resultLine(r(200, 545), "sPoints"), "You won 545 points");
    assert.equal(resultLine(r(200, 0), "sPoints"), "You lost 200 sPoints");
    assert.equal(resultLine(r(200, 545), "points", true), "You'd have won +345");
    assert.equal(resultLine(r(200, 0), "points", true), "You'd have lost −200");
  });
});

describe("Derby medallions on a phone", () => {
  const tanHalf = Math.tan((30 * Math.PI) / 360);
  it("never cover more than their share of the view, and vanish at the lens", () => {
    for (const depth of [1, 1.5, 2.5, 4, 8, 20]) {
      const s = capOnScreen(0.52, depth, tanHalf, 0.12);
      assert.ok(s / (2 * depth * tanHalf) <= 0.12 + 1e-9, `at ${depth} m`);
      assert.ok(s <= 0.52);
    }
    assert.equal(capOnScreen(0.4, 30, tanHalf, 0.12), 0.4, "far away: its own size");
    assert.equal(capOnScreen(0.4, BILLBOARD_NEAR - 0.01, tanHalf, 0.12), 0, "brushing the lens: hidden");
    assert.equal(capOnScreen(0.4, -2, tanHalf, 0.12), 0, "behind the camera: hidden");
    assert.equal(capOnScreen(0.4, Number.NaN, tanHalf, 0.12), 0);
  });
});

describe("Chog's billing agrees with the walk-out call", () => {
  it("bills EVEN exactly when the announcer calls it level (commentary.evenFight)", () => {
    let mismatch = 0;
    let evens = 0;
    for (let i = 0; i < 3000; i++) {
      const L = lineupFor("chog-fight", hex(`even:${i}`));
      const ch: [number, number] = [L.entrants[0].weight / L.total, L.entrants[1].weight / L.total];
      const even = evenFight(ch[0], ch[1]);
      const [a, b] = fav(ch);
      if (even) evens++;
      if ((a === "EVEN") !== even || (b === "EVEN") !== even) mismatch++;
      if (!even) assert.notEqual(a, b);
    }
    assert.equal(mismatch, 0);
    assert.ok(evens > 0);
    assert.deepEqual(fav([null, 0.6]), ["EVEN", "EVEN"]);
  });
  it("the walk-out's own call uses the same test", () => {
    // a lineup the old 0.02 card billed FAVOURITE/UNDERDOG while the call said level
    for (let i = 0; i < 3000; i++) {
      const L = lineupFor("chog-fight", hex(`even:${i}`));
      const ch: [number, number] = [L.entrants[0].weight / L.total, L.entrants[1].weight / L.total];
      if (Math.abs(ch[0] - ch[1]) < 0.02 || !evenFight(ch[0], ch[1])) continue;
      assert.deepEqual(fav(ch), ["EVEN", "EVEN"]);
      assert.ok(walkoutCalls(L, {}).length > 0);
      return;
    }
    assert.fail("no lineup between 0.02 and EVEN_WITHIN");
  });
});
