import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { DERBY_V4, DERBY_V5 } from "../config";
import { lineupForDerbyV4, raceScriptV4, raceScriptV5, winnerFromDigest, type RaceScript } from "../engine";
import { showDuration } from "../ui/timeline";
import { OUT, RAIL, SEP_L, SEP_W, lateralAt, lateralOf, makeLatFrame } from "../ui/three/molandak/lateral";
import { LAP, MAX_FIELD, OVAL_GROWTH, STALL_W, TRACK_SCALE, TRACK_W, V3_LAP, distancesAt, focusS, gateD, makePoint, pathAt, planOf, stallEdge } from "../ui/three/molandak/layout";
import { PHOTO, photoAt, photoPlanOf } from "../ui/three/molandak/photo";
import { shotAt, storyOf } from "../ui/three/molandak/story";
import { hiddenShare, winnerAngle, winnerDist, winnerDrift, winnerTurn, WINNER_CAM } from "../ui/three/molandak/winnerCam";

/**
 * The Derby track in 3D (ui/three/molandak), for v4 and v5 races (both are shown on the v5 oval,
 * 1.5 × v4's): the oval's size, a gate and lanes for any field from 2 to 10, runners that never run through each other, and a photo-finish moment that fits the show.
 * Pure geometry and the cached lateral sim, so no WebGL is needed.
 */
const bytes = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hex = (s: string) => createHash("sha256").update(s).digest("hex");

/** a few races for every field size 2..10 (and every photo finish among the first few hundred) */
function sample(perField: number, make: typeof raceScriptV4) {
  const byField = new Map<number, RaceScript[]>();
  const photos: RaceScript[] = [];
  for (let i = 0; i < 3000; i++) {
    const L = lineupForDerbyV4(hex(`v4-layout:${i}`));
    const n = L.entrants.length;
    const have = byField.get(n) ?? [];
    const wantPhoto = photos.length < 24;
    if (have.length >= perField && !wantPhoto) continue;
    const winner = winnerFromDigest(bytes(`v4-layout-win:${i}`), L) ?? 0;
    const script = make(bytes(`v4-layout-script:${i}`), winner, n, L.entrants.map((e) => e.style!));
    if (have.length < perField) byField.set(n, [...have, script]);
    if (script.photo && wantPhoto) photos.push(script);
    if ([...Array(9)].every((_, k) => (byField.get(k + 2)?.length ?? 0) >= perField) && photos.length >= 24) break;
  }
  return { byField, photos };
}
const v4 = sample(2, raceScriptV4);
const v5 = sample(2, raceScriptV5);
const byField = new Map([...v4.byField].map(([n, s]) => [n, [...s, ...(v5.byField.get(n) ?? [])]] as const));
const photos = [...v4.photos, ...v5.photos];

describe("Derby track: size", () => {
  it("one lap is 2.25× the v3 lap (1.5× v4's), run at v4's pace: the race lasts longer, the runners don't speed up", () => {
    assert.ok(Math.abs(LAP / V3_LAP - TRACK_SCALE) < 0.02, `lap ${LAP.toFixed(2)} m vs v3 ${V3_LAP.toFixed(2)} m`);
    assert.ok(Math.abs(TRACK_SCALE - 1.5 * 1.5) < 1e-9);
    const pace = LAP / DERBY_V5.runMs / ((LAP / OVAL_GROWTH) / DERBY_V4.runMs);
    assert.ok(pace > 0.95 && pace < 1.05, `v5 pace is ${pace.toFixed(3)}× v4`);
  });

  it("ten runners fit abreast between the rails, and the gate's stalls are a body wide", () => {
    assert.ok(STALL_W >= SEP_W - 1e-9);
    assert.ok(RAIL + (MAX_FIELD - 1) * SEP_W <= OUT + 1e-9, "ten abreast");
    assert.ok(OUT < TRACK_W && RAIL > 0);
  });

  it("every stall of every field 2..10 sits on the track, every runner starts inside its lines", () => {
    for (let n = 2; n <= MAX_FIELD; n++) {
      assert.ok(stallEdge(0) >= 0, "the gate's inside edge");
      assert.ok(stallEdge(n) <= TRACK_W, `the gate's outside edge with ${n}`);
      for (let lane = 0; lane < n; lane++) {
        assert.ok(gateD(lane) - STALL_W / 2 >= stallEdge(0) - 1e-9 && gateD(lane) + STALL_W / 2 <= stallEdge(n) + 1e-9);
        assert.ok(gateD(lane) >= RAIL && gateD(lane) <= OUT, `lane ${lane} starts between the lines`);
      }
    }
  });
});

describe("Derby track: lanes", () => {
  it("covers every field size 2..10", () => {
    for (let n = 2; n <= MAX_FIELD; n++) for (const s of [v4, v5]) assert.ok((s.byField.get(n)?.length ?? 0) >= 1, `no ${n}-runner race sampled`);
  });

  it("every runner stays between the rails, and no two runners overlap, for the whole show", () => {
    let close = 0;
    for (const [n, scripts] of byField)
      for (const s of scripts) {
        const lat = lateralOf(s);
        const plan = planOf(s);
        assert.equal(lat.n, n);
        const dist: number[] = [];
        for (let k = 0; k < lat.steps; k++) {
          const ms = k * 50;
          if (ms > plan.total) break;
          distancesAt(s, ms, dist);
          for (let i = 0; i < n; i++) {
            const d = lat.d[k * n + i];
            assert.ok(d >= RAIL - 1e-3 && d <= OUT + 1e-3, `${n} runners: lane ${i} at ${d.toFixed(3)} m, ${ms} ms`);
            for (let j = i + 1; j < n; j++) {
              if (Math.abs(dist[i] - dist[j]) >= SEP_L) continue;
              close++;
              const gap = Math.abs(lat.d[k * n + j] - d);
              assert.ok(gap >= SEP_W - 2e-3, `${n} runners: lanes ${i} and ${j} overlap (${gap.toFixed(3)} m apart) at ${ms} ms`);
            }
          }
        }
      }
    // not vacuous: plenty of runners were alongside each other
    assert.ok(close > 1000, `${close} close pairs checked`);
  });

  it("the cameras' focus is finite for every field, a match race included", () => {
    for (const [, scripts] of byField)
      for (const s of scripts) {
        const plan = planOf(s);
        for (let ms = plan.runStart; ms <= plan.total; ms += 997) assert.ok(Number.isFinite(focusS(s, ms)));
      }
  });
});

describe("Derby track: the photo finish", () => {
  it("photo finishes were sampled", () => {
    for (const s of [v4, v5]) assert.ok(s.photos.length >= 10, `${s.photos.length} photos`);
  });

  it("the photo moment fits inside the show and holds the result until the call", () => {
    for (const s of [...photos, ...[...byField.values()].flat()]) {
      const p = photoPlanOf(s);
      if (!s.photo) {
        assert.equal(p, null);
        continue;
      }
      assert.ok(p);
      const plan = planOf(s);
      const total = showDuration(s);
      assert.equal(plan.total, total);
      assert.equal(p.from, plan.cross[s.order[0]]);
      assert.ok(p.from < p.resolve && p.resolve < p.end, "line < call < cut");
      assert.ok(p.end <= total - PHOTO.minWinnerMs + 1e-6 || p.end === p.from + PHOTO.resolveMs + 200);
      assert.ok(p.end <= total && p.stripEnd <= total, "never past the show");
      assert.equal(p.lanes[0], s.order[0], "the winner first on the print");
      assert.ok(p.lanes.length >= 2 && p.lanes.length <= PHOTO.onPrint);
      assert.equal(p.behind[0], 0);
      for (let k = 1; k < p.behind.length; k++) assert.ok(p.behind[k] >= p.behind[k - 1] - 1e-9, "finishing order on the print");
      // before the line: nothing; frozen at the line; slow motion; the call; back to the show clock
      assert.equal(photoAt(p, p.from - 1).live, false);
      const at = photoAt(p, p.from + 10);
      assert.ok(at.live && at.frozen && !at.resolved && at.vms === p.from);
      const slow = photoAt(p, p.from + PHOTO.holdMs + 100);
      assert.ok(slow.vms > p.from && slow.vms < p.from + 100);
      assert.ok(photoAt(p, p.resolve).resolved);
      assert.equal(photoAt(p, p.end).vms, p.end);
      assert.equal(photoAt(p, p.from + 10, false).vms, p.from + 10, "reduced motion: no freeze");
    }
  });
});

describe("Derby track: the winner shot", () => {
  it("no rival stands in front of the winner, on a wide stage or a phone", () => {
    const lat = makeLatFrame();
    const pt = makePoint();
    const dist: number[] = [];
    let turned = 0;
    let steps = 0;
    let hidden = 0;
    for (const s of [...photos.slice(0, 6), ...photos.slice(-6), ...[...byField.values()].flat()]) {
      const w = s.order[0];
      const total = showDuration(s);
      const shot = storyOf(s, w, false).shots.at(-1)!;
      assert.equal(shot.kind, "winner");
      const from = Math.max(shot.from, photoPlanOf(s, w)?.end ?? 0);
      for (const k of [1, 1.27]) {
        const turn = winnerTurn(s, w, from, total, k);
        assert.equal(turn, winnerTurn(s, w, from, total, k), "the same every time");
        if (turn !== 0) turned++;
        for (let ms = from; ms <= total; ms += 300) {
          assert.equal(shotAt(storyOf(s, w, false), ms).kind, "winner");
          distancesAt(s, ms, dist);
          lateralAt(s, ms, lat);
          const at = s.splits.map((_, i) => {
            pathAt(dist[i], lat.d[i], pt);
            return { x: pt.x, z: pt.z };
          });
          const t = (ms - from) / 1000;
          const a = winnerAngle(dist[w], lat.d[w], turn) + winnerDrift(t, false);
          const r = winnerDist(t, k);
          steps++;
          if (hiddenShare(at[w].x + Math.cos(a) * r, WINNER_CAM.y, at[w].z + Math.sin(a) * r, at, w) > 0.4) hidden++;
        }
      }
    }
    assert.ok(turned > 0, "some rounds need the turn");
    assert.ok(hidden / steps < 0.02, `the winner is hidden ${((100 * hidden) / steps).toFixed(1)}% of the time`);
  });
});
