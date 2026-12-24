import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { FRAME, oldFrame, openingOf } from "./opening";
import { AT } from "./plan";
import { SEAT_X } from "./stands";
import { RAD } from "./view";
import { free } from "./walk";

const SIZES = [[1280, 800], [1536, 864], [2560, 1080], [1024, 1100], [384, 653], [740, 360], [320, 900]];

describe("the old picture's camera", () => {
  it("still has the Director's numbers", () => {
    const text = readFileSync(new URL("../casino/scene/Director.tsx", import.meta.url), "utf8");
    const hero = /\bhero: \{([\s\S]*?)\n {2}\},/.exec(text)?.[1] ?? "";
    const has = (what: string) => assert.ok(hero.replace(/\s+/g, " ").includes(what), `the hero's frame has no "${what}" any more`);
    has(`target: [${FRAME.target.join(", ")}]`);
    has(`az: ${FRAME.az}`);
    has(`el: ${FRAME.el}`);
    has(`mmWide: ${FRAME.mmWide}`);
    has(`mmTall: ${FRAME.mmTall}`);
    has(`rectWide: [${FRAME.wide.join(", ")}]`);
    has(`rectTall: [${FRAME.tall.join(", ")}]`);
  });
  it("puts the machine in its part of the picture", () => {
    for (const [w, h] of SIZES) {
      const f = oldFrame(w / h);
      assert.ok(f.d > 1.2 && f.d <= 12 && f.fov >= 28 && f.fov < 80, `${w}x${h}: ${JSON.stringify(f)}`);
    }
    const wide = oldFrame(1.6);
    assert.ok(wide.sx > 0.2, "the machine is on the right of a wide picture");
    assert.ok(oldFrame(0.588).sy > 0.1, "and in the upper half of a phone's");
  });
});

describe("the same picture in the hall", () => {
  it("stands on free floor, looks at the machine, and hardly further round than before", () => {
    for (const [w, h] of SIZES) {
      const v = openingOf(w / h, SEAT_X);
      assert.ok(free(v.x, v.z), `${w}x${h}`);
      assert.ok(FRAME.az - v.yaw >= 0 && FRAME.az - v.yaw < 8.5 * RAD, String(v.yaw / RAD));
      // straight ahead is the point the old camera looked at
      const flat = Math.hypot(v.x - SEAT_X - FRAME.target[0], v.z - AT.slots.z);
      const x = v.x - Math.sin(v.yaw) * flat;
      assert.ok(Math.abs(x - SEAT_X - FRAME.target[0]) < 0.1, String(x));
      assert.ok(v.y > 1.8 && v.y < 2.4);
    }
  });
});
