import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fightScript, raceScriptV3 } from "../engine";
import { fightCues, raceCues } from "../ui/conductor";
import { DOWN_COUNT, FIGHT, fightPlan, showDuration } from "../ui/timeline";
import { bettingMood, fightMood, raceMood, type CrowdMood } from "../ui/three/crowd/mood";
import { planOf } from "../ui/three/molandak/layout";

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
