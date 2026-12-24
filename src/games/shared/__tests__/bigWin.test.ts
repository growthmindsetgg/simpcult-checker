import { test } from "node:test";
import assert from "node:assert/strict";
import { BIG_WIN, CLAP, CLAP_AT, CLAP_END, celebrate, cheerPose, clapForce, croupierHere, croupierSeen, endCelebration, getCheer, isBigWin, makeCheerPose, subscribeCheer, winLevel } from "../bigWinRule";
import { burstAt, planShow, showEnds } from "../fireworks";

test("a big win: many times the stake, or a lot of points with a real profit", () => {
  // slot: the machine's 8x line and up, on any bet
  assert.equal(winLevel(10, 80), "big");
  assert.equal(winLevel(10, 79), "small");
  // roulette: a number, a split, a corner, a six line's 6x is not
  assert.equal(winLevel(100, 3_600), "big");
  assert.equal(winLevel(100, 900), "big");
  assert.equal(winLevel(100, 600), "small");
  // even money is never big, however many points
  assert.equal(winLevel(5_000, 10_000), "small");
  // 21: a natural on the top bet is, on half of it isn't
  assert.equal(winLevel(1_000, 2_500), "big");
  assert.equal(winLevel(500, 1_250), "small");
  assert.equal(isBigWin(1_000, 2_500), true);
  // the edges of the points rule
  assert.equal(winLevel(BIG_WIN.points / (1 + BIG_WIN.profit), BIG_WIN.points), "big");
  assert.equal(winLevel(BIG_WIN.points / (1 + BIG_WIN.profit), BIG_WIN.points - 1), "small");
});

test("getting your stake back, or part of it, is no win", () => {
  for (const [stake, back] of [
    [100, 100],
    [100, 40],
    [100, 0],
    [0, 0],
    [0, 500],
    [Number.NaN, 100],
    [100, Number.NaN],
  ])
    assert.equal(winLevel(stake, back), null, `${stake} -> ${back}`);
});

test("celebrate tells its listeners once per win, and the next round ends it", () => {
  let calls = 0;
  const off = subscribeCheer(() => calls++);
  celebrate(100, 50, 1_000);
  assert.equal(getCheer(), null);
  assert.equal(calls, 0);
  celebrate(100, 3_600, 1_000);
  const first = getCheer();
  assert.equal(first?.level, "big");
  assert.equal(first?.at, 1_000);
  celebrate(100, 200, 9_000);
  assert.equal(getCheer()?.level, "small");
  assert.notEqual(getCheer()?.id, first?.id);
  endCelebration();
  assert.equal(getCheer(), null);
  assert.equal(calls, 3);
  off();
  celebrate(100, 3_600);
  assert.equal(calls, 3);
  endCelebration();
});

test("her palms meet exactly when each clap sounds, and are apart in between", () => {
  const p = makeCheerPose();
  assert.equal(CLAP_AT.length, CLAP.count);
  CLAP_AT.forEach((at, i) => {
    cheerPose("big", at, p);
    assert.ok(p.gap < 0.02 && p.clap > 0.97, `together at ${at}`);
    assert.ok(clapForce(i) > 0 && clapForce(i) <= 1);
    if (i === 0) return;
    assert.ok(at > CLAP_AT[i - 1] + 150);
    cheerPose("big", (at + CLAP_AT[i - 1]) / 2, p);
    assert.ok(p.gap > 0.4, `apart before ${at}`);
  });
  // no jump: the pose moves smoothly through the whole reaction
  let gap = cheerPose("big", 0, p).gap;
  let clap = p.clap;
  for (let t = 4; t < CLAP_END + 1_000; t += 4) {
    cheerPose("big", t, p);
    assert.ok(((p.clap === 0 && clap === 0) || Math.abs(p.gap - gap) < 0.12) && Math.abs(p.clap - clap) < 0.05, `smooth at ${t}`);
    gap = p.gap;
    clap = p.clap;
  }
  assert.equal(p.clap, 0);
  assert.equal(p.face, 0);
});

test("a small win is a smile and a nod, no clap; nothing at all is a rest pose", () => {
  const p = makeCheerPose();
  let nod = 0;
  let face = 0;
  for (let t = 0; t < 3_000; t += 10) {
    cheerPose("small", t, p);
    assert.equal(p.clap, 0);
    nod = Math.max(nod, p.nod);
    face = Math.max(face, p.face);
  }
  assert.ok(nod > 0.1 && face > 0.9);
  cheerPose(null, 500, p);
  assert.deepEqual([p.clap, p.face, p.nod], [0, 0, 0]);
});

test("the claps only sound while she's being drawn", () => {
  assert.equal(croupierHere(50_000), false);
  croupierSeen(50_000);
  assert.equal(croupierHere(50_100), true);
  assert.equal(croupierHere(51_000), false);
});

test("the fireworks: the same show for the same win, inside the view, a few seconds long, bigger for more", () => {
  for (const multiple of [2.5, 8, 36, 250])
    for (const seed of [1, 2, 3, 77]) {
      const show = planShow(seed, multiple);
      assert.deepEqual(show, planShow(seed, multiple));
      for (const s of show) {
        assert.ok(s.x > 0.02 && s.x < 0.98 && s.y > 0.02 && s.y < 0.8);
        assert.ok(s.at >= 0 && s.rise > 0.2 && burstAt(s) > s.at);
      }
      assert.ok(showEnds(show) > 2.5 && showEnds(show) < 8, `${showEnds(show)} s`);
    }
  assert.ok(planShow(1, 250).length > planShow(1, 8).length);
});
