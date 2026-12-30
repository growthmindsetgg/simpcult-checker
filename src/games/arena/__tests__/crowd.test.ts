import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fightScript, raceScriptV3 } from "../engine";
import { fightCues, raceCues } from "../ui/conductor";
import { DOWN_COUNT, FIGHT, fightPlan, showDuration } from "../ui/timeline";
import { PerspectiveCamera, Matrix4, Vector3 } from "three";
import { bettingMood, fightMood, raceMood, type CrowdMood } from "../ui/three/crowd/mood";
import { TAPS, TAP_GAP, TAP_LIFE, TAP_SOUND_GAP, Taps, fanAt } from "../ui/three/crowd/taps";
import { CHOG_CELLS, DERBY_CELLS, DERBY_PROPS, DERBY_TEES, TEE_CELLS, paintTeeAtlas, type TeeCell } from "../ui/three/crowd/tees";
import { paintBanners } from "../ui/three/molandak/banners";
import { newCheer, showBursts, updateCheer } from "../ui/three/molandak/cheer";
import type { ShowFrame } from "../ui/three/molandak/frame";
import { LAP, STRAIGHT, TRACK_W, makePoint, pathAt, planOf } from "../ui/three/molandak/layout";
import { STAND, outFrom, standSeats, trackAt } from "../ui/three/molandak/stands";

const bytesOf = (tag: string, i: number) => new Uint8Array(createHash("sha256").update(`crowd-test:${tag}:${i}`).digest());
const KEYS: (keyof CrowdMood)[] = ["energy", "stand", "arms", "clap", "hands", "wave", "beat", "phones", "flash", "lean", "boo"];

function inRange(m: CrowdMood, where: string) {
  for (const k of KEYS) {
    assert.ok(Number.isFinite(m[k]), `${where}: ${k} is ${m[k]}`);
    assert.ok(m[k] >= 0 && m[k] <= (k === "energy" ? 1.45 : 1), `${where}: ${k} = ${m[k]}`);
  }
}

describe("the crowd's mood (what you see and hear)", () => {
  const fights = Array.from({ length: 40 }, (_, i) => ({ s: fightScript(bytesOf("fight", i), i % 2), winner: i % 2 }));
  const races = Array.from({ length: 40 }, (_, i) => ({ s: raceScriptV3(bytesOf("race", i), i % 6, 6), winner: i % 6 }));

  it("is a pure function of the plan and the clock, and stays in range all show long", () => {
    for (const { s } of fights) {
      const p = fightPlan(s);
      for (let ms = -500; ms < p.total + 500; ms += 97) {
        const a = fightMood(p, ms);
        const b = fightMood(p, ms);
        assert.deepEqual(a, b);
        inRange(a, `fight ms ${ms}`);
      }
    }
    for (const { s } of races) {
      for (let ms = -500; ms < showDuration(s) + 500; ms += 113) {
        const a = raceMood(s, ms);
        assert.deepEqual(a, raceMood(s, ms));
        inRange(a, `race ms ${ms}`);
      }
    }
    inRange(bettingMood(), "betting");
  });

  it("erupts at the KO: on its feet, arms up, louder than any calm moment of the fight", () => {
    for (const { s } of fights) {
      const p = fightPlan(s);
      const ko = fightMood(p, p.koHit + 1200);
      assert.ok(ko.stand > 0.95, `stand ${ko.stand}`);
      assert.ok(ko.arms > 0.8, `arms ${ko.arms}`);
      assert.ok(ko.energy > 1.2, `energy ${ko.energy}`);
      // a break between rounds is quieter than the KO
      const brk = fightMood(p, p.roundEnd[0] + FIGHT.breakMs / 2);
      assert.ok(brk.energy < ko.energy - 0.5);
      assert.ok(brk.clap > 0.15, "applause between rounds");
      // the celebration: waving, phones up
      const cel = fightMood(p, p.koStart + FIGHT.countMs + FIGHT.replayMs + 1500);
      assert.ok(cel.wave > 0.5 && cel.phones > 0.3);
    }
  });

  it("stands and counts along with the referee on a knockdown", () => {
    let seen = 0;
    for (const { s } of fights) {
      const p = fightPlan(s);
      for (const e of p.events) {
        if (e.k !== "down") continue;
        seen++;
        const one = e.start + DOWN_COUNT.firstMs + 110;
        const m = fightMood(p, one);
        assert.ok(m.stand > 0.7, `stand ${m.stand}`);
        assert.ok(m.beat > 0.9, `beat on "one" ${m.beat}`);
        assert.ok(fightMood(p, e.start + DOWN_COUNT.firstMs + DOWN_COUNT.stepMs / 2 + 200).beat < m.beat);
      }
    }
    assert.ok(seen > 0, "some fights have a knockdown");
  });

  it("swells through the last lap and peaks at the post", () => {
    for (const { s } of races) {
      const plan = planOf(s);
      const win = plan.cross[s.order[0]];
      const mid = raceMood(s, plan.runStart + (win - plan.runStart) * 0.4);
      const late = raceMood(s, win - 1500);
      const post = raceMood(s, win + 300);
      assert.ok(late.energy > mid.energy, `late ${late.energy} > mid ${mid.energy}`);
      assert.ok(post.energy > late.energy && post.stand > 0.95 && post.arms > 0.6);
      // "and they're off": the surge as the gates open
      assert.ok(raceMood(s, plan.runStart + 400).energy > raceMood(s, plan.runStart - 200).energy + 0.3);
    }
  });
});

describe("the sound cues", () => {
  it("rings the bells, counts every knockdown, and erupts at the KO", () => {
    for (let i = 0; i < 30; i++) {
      const s = fightScript(bytesOf("cues", i), i % 2);
      const p = fightPlan(s);
      const cues = fightCues(s, i % 3 ? "chog-fight" : "moncock-fight", null);
      const names = cues.map((c) => c.name);
      assert.ok(names.includes("walkout") && names.includes("bell:open") && names.includes("ko") && names.includes("celebrate"));
      assert.equal(cues.find((c) => c.name === "ko")!.at, p.koHit);
      assert.equal(names.filter((n) => n.startsWith("ko-count:")).length, 10);
      const downs = p.events.filter((e) => e.k === "down").reduce((a, e) => a + (e.k === "down" ? e.count : 0), 0);
      assert.equal(names.filter((n) => n.startsWith("count:")).length, downs);
      assert.equal(names.filter((n) => n.startsWith("round-end:")).length, p.roundEnd.length - 1);
      // no bettor: no stings
      assert.ok(!names.includes("win") && !names.includes("lose"));
      for (const c of cues) assert.ok(c.at >= 0 && c.at < p.total, `${c.name} at ${c.at}`);
    }
  });

  it("starts the race at the off, calls it, and roars as the winner crosses", () => {
    for (let i = 0; i < 30; i++) {
      const s = raceScriptV3(bytesOf("rcues", i), i % 6, 6);
      const plan = planOf(s);
      const cues = raceCues(s, true);
      const finish = cues.find((c) => c.name === "finish")!;
      assert.equal(finish.at, plan.cross[s.order[0]]);
      assert.equal(cues.find((c) => c.name === "off")!.at, plan.runStart);
      const calls = cues.filter((c) => c.name.startsWith("caller:"));
      assert.ok(calls.length >= 4, `${calls.length} caller phrases`);
      for (let k = 1; k < calls.length; k++) {
        assert.ok(calls[k].at > calls[k - 1].at);
        // the caller's pitch (tension) only climbs
        assert.ok(Number(calls[k].name.slice(7)) >= Number(calls[k - 1].name.slice(7)));
      }
      assert.ok(calls[calls.length - 1].at < finish.at);
      assert.ok(cues.some((c) => c.name === "win"));
    }
  });
});

describe("the spectators", () => {
  it("never use Math.random (every viewer sees the same crowd)", () => {
    const dir = join(process.cwd(), "src/games/arena/ui/three/crowd");
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      assert.ok(!/Math\.random/.test(src), `${f} uses Math.random`);
    }
  });
});

/** runs `f` with a canvas that writes down what is drawn on it */
function drawn(f: (ctx: CanvasRenderingContext2D) => void): { ops: string; words: string[] } {
  const ops: string[] = [];
  const words: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (o, k) => {
      if (k in o) return o[k as string];
      if (k === "measureText") return (t: string) => ({ width: t.length * 60, actualBoundingBoxAscent: 72, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: t.length * 60 });
      return (...a: unknown[]) => {
        if (k === "fillText") words.push(String(a[0]).toUpperCase());
        ops.push(`${String(k)}(${a.map((x) => (typeof x === "number" ? x.toFixed(1) : typeof x === "string" ? x : "*")).join()})`);
        return { addColorStop() {} };
      };
    },
    set: (o, k, v) => {
      o[k as string] = v;
      ops.push(`${String(k)}=${String(v)}`);
      return true;
    },
  });
  const g = globalThis as Record<string, unknown>;
  const was = { Path2D: g.Path2D, document: g.document, getComputedStyle: g.getComputedStyle };
  g.Path2D = class {
    moveTo() {}
    lineTo() {}
    closePath() {}
    quadraticCurveTo() {}
    bezierCurveTo() {}
    arc() {}
    ellipse() {}
    rect() {}
    addPath() {}
  };
  g.document = { documentElement: {}, createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  g.getComputedStyle = () => ({ getPropertyValue: () => "" });
  try {
    f(ctx as unknown as CanvasRenderingContext2D);
  } finally {
    Object.assign(g, was);
  }
  return { ops: ops.join(";"), words };
}

describe("the fan tees", () => {
  const printOf = (c: TeeCell) => drawn((ctx) => c.paint({ ctx, w: 192, h: 256 }));

  it("are all different: every design has its own name, its own artwork, and its own look", () => {
    for (const [set, cells] of [
      ["house", TEE_CELLS],
      ["derby", DERBY_CELLS],
      ["chog", CHOG_CELLS],
    ] as const) {
      assert.ok(cells.length >= 8, `${set}: ${cells.length} designs`);
      assert.equal(new Set(cells.map((c) => c.design)).size, cells.length, `${set}: names`);
      assert.equal(new Set(cells.map((c) => printOf(c).ops)).size, cells.length, `${set}: artwork`);
      assert.equal(new Set(cells.map((c) => [c.tee, c.sleeve, c.trim].join())).size, cells.length, `${set}: shirt, sleeves and trim`);
    }
  });

  it("in the Chog Fight crowd are mostly Simp Cult's crash chart, in several cuts", () => {
    const share = (keep: (c: TeeCell) => boolean) => CHOG_CELLS.filter(keep).reduce((s, c) => s + c.weight, 0) / CHOG_CELLS.reduce((s, c) => s + c.weight, 0);
    assert.ok(share((c) => c.brand === "simp") > 0.7);
    assert.ok(CHOG_CELLS.filter((c) => c.brand === "simp").length >= 5);
    for (const c of CHOG_CELLS.filter((c) => c.brand === "simp")) assert.deepEqual(printOf(c).words.sort(), ["CULT", "SIMP"], c.design);
    // the Moncock pit's crowd is the house set, unchanged
    assert.equal(TEE_CELLS.filter((c) => c.brand === "simp").length, 2);
  });

  it("at the Derby are Molandak only, and so are the flags, signs and banners", () => {
    assert.ok(DERBY_CELLS.every((c) => c.brand === "molandak"));
    assert.ok(DERBY_PROPS.flags.length >= 2 && DERBY_PROPS.signs.length >= 2);
    const words = [...drawn(() => void paintTeeAtlas(DERBY_TEES)).words, ...drawn(() => void paintBanners()).words];
    assert.ok(words.some((w) => w.includes("MOLANDAK")));
    for (const w of words) assert.ok(!/CHOG|MONCOCK|CRASH|NAD|SIMP/.test(w), `"${w}" at the Derby`);
    assert.equal(DERBY_TEES.cells, DERBY_CELLS);
  });
});

describe("the Derby's stands", () => {
  const all = (t: "high" | "mid" | "low") => Object.values(standSeats(t)).flat();

  it("are full, on every device, and the same for everyone", () => {
    assert.ok(all("high").length > 1200 && all("high").length < 1500, `high ${all("high").length}`);
    assert.ok(all("mid").length > 950 && all("mid").length < all("high").length, `mid ${all("mid").length}`);
    assert.ok(all("low").length > 700 && all("low").length < all("mid").length, `low ${all("low").length}`);
    assert.deepEqual(standSeats("mid"), standSeats("mid"));
  });

  it("keep everyone off the track and off the apron the cameras work from", () => {
    for (const t of ["high", "mid", "low"] as const)
      for (const s of all(t)) {
        const out = outFrom(s.x, s.z);
        assert.ok(out < -0.6 || out > TRACK_W + 0.6, `${t}: someone on the track at ${s.x}, ${s.z}`);
        if (Math.abs(s.x) < STRAIGHT / 2 + 3 && s.z > 0 && out > 0) assert.ok(s.z > STAND.z0 - 1.35, `${t}: someone on the apron at ${s.x}, ${s.z}`);
        assert.ok(s.track! >= 0 && s.track! < 1 && s.section! >= 0 && s.section! < 1);
      }
  });

  it("know where they are round the course, so the wave runs with the pack", () => {
    const p = makePoint();
    for (let s = 0; s < LAP; s += 0.7) {
      pathAt(s, 3, p);
      const d = Math.abs(trackAt(p.x, p.z) - s / LAP);
      assert.ok(Math.min(d, 1 - d) < 0.002, `s ${s}: ${trackAt(p.x, p.z)}`);
    }
  });
});

describe("tapping the crowd", () => {
  it("counts a tap, not a drum roll, and lets each cheer run out", () => {
    const t = new Taps();
    assert.ok(!t.live(0));
    assert.ok(t.add(1, 0, 2, 2, 10));
    assert.ok(!t.add(1, 0, 2, 2, 10 + TAP_GAP * 0.5));
    assert.ok(t.add(3, 0, 2, 2, 10 + TAP_GAP * 1.5));
    assert.equal(t.slots.filter((_, i) => t.age(i, 10.5) >= 0).length, 2);
    assert.ok(!t.live(10 + TAP_LIFE + 1));
    // never more than TAPS at once, however long you keep at it
    for (let k = 0; k < 40; k++) t.add(k, 0, 0, 2, 20 + k * 0.2);
    assert.equal(t.slots.length, TAPS);
    assert.ok(t.sound(30) && !t.sound(30 + TAP_SOUND_GAP * 0.5) && t.sound(30 + TAP_SOUND_GAP * 1.1));
  });

  it("finds the fan under the finger, the nearer of two, and nobody on an empty track", () => {
    const cam = new PerspectiveCamera(40, 2, 0.1, 100);
    cam.position.set(0, 1, 10);
    cam.lookAt(0, 0.6, 0);
    cam.updateMatrixWorld();
    const m = new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
    const fans = [
      { x: 0, y: 0, z: -6, scale: 1 },
      { x: 0, y: 0, z: 0, scale: 1 },
      { x: 4, y: 0, z: 0, scale: 1 },
      { x: 0, y: 0, z: 14, scale: 1 },
    ];
    const hit = (x: number, y: number, z: number) => {
      const p = new Vector3(x, y, z).project(cam);
      return fanAt(fans, m, p.x, p.y, 800, 400, 22)?.index ?? null;
    };
    assert.equal(hit(0, 0.6, 0), 1);
    assert.equal(hit(4, 0.6, 0), 2);
    assert.equal(hit(-3, 0, 2), null);
  });
});

describe("the Derby fans' reactions", () => {
  const frame = (o: Partial<ShowFrame>) =>
    ({
      t: 50, round: true, started: true, runStart: 1000, vms: 30_000, ms: 30_000, n: 4, order: [2, 0, 1, 3], s: [40, 30, 44, 20], px: [0, 0, 1, 0], pz: [9, 9, 9, 9],
      pick: -1, picks: [], winner: 2, called: false, fete: -1, celebrate: -1, photo: null, story: { events: [{ ms: 29_700, kind: "lead", lane: 2 }], shots: [] }, ...o,
    }) as unknown as ShowFrame;
  const cheer = (o: Partial<ShowFrame>, reduced = false) => {
    const c = newCheer();
    updateCheer(c, frame(o), reduced);
    return c;
  };

  it("roll a wave with the pack, lift the new leader's backers, and stir yours when your runner leads", () => {
    const c = cheer({});
    assert.ok(c.wave > 0.6 && c.wave <= 1);
    assert.ok(Math.abs(c.pack - (44 / LAP) % 1) < 1e-9);
    assert.equal(c.lead, 2);
    assert.ok(c.lift > 0.9 && cheer({ vms: 36_000 }).lift < 0.4);
    assert.equal(c.stir, 0);
    assert.ok(cheer({ pick: 2, picks: [2] }).stir > 0.4 && cheer({ pick: 1, picks: [1] }).stir === 0);
    // reduced motion: no wave
    assert.equal(cheer({}, true).wave, 0);
  });

  it("never give away a photo finish before the judge does", () => {
    const photo = { from: 0, resolve: 1, end: 2, stripEnd: 3, lanes: [2, 0], behind: [0, 0.1] } as unknown as ShowFrame["photo"];
    const wait = { photo, celebrate: 0.6, called: false, fete: -1, pick: 2, picks: [2] };
    const c = cheer(wait);
    assert.deepEqual([c.winner, c.result, c.lead, c.lift, c.stir, c.pack], [-1, 0, -1, 0, 0, 0]);
    assert.ok(showBursts(frame(wait)).every((b) => b.age < 0));
    const out = cheer({ ...wait, called: true, fete: 1.2, celebrate: 2.6 });
    assert.equal(out.winner, 2);
    assert.ok(out.result > 0.95);
    assert.ok(showBursts(frame({ ...wait, called: true, fete: 1.2, celebrate: 2.6 })).some((b) => b.age >= 0));
  });
});
