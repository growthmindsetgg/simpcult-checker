/**
 * The boxing booth (Moncock Fight) talks over the referee's count: a knockdown's call is kept short
 * enough, when the count runs long enough, for a "count" line before the rising. It used to never
 * air (0 in 600 fights): the knockdown's call took all the air before the "up" line.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightScript, lineupFor } from "../engine";
import { fightCalls } from "../commentary";
import { fightPlan } from "../ui/timeline";

const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hexOf = (s: string) => createHash("sha256").update(s).digest("hex");

describe("the boxing booth's count over a knockdown", () => {
  it("airs on a good share of Moncock knockdowns, without costing the knockdowns their calls", () => {
    let downs = 0;
    let counted = 0;
    let called = 0;
    let up = 0;
    for (let i = 0; i < 400; i++) {
      const lu = lineupFor("moncock-fight", hexOf(`boxing-count:${i}`));
      const s = fightScript(bytesOf(`boxing-count-script:${i}`), i % 2);
      const p = fightPlan(s);
      const calls = fightCalls(s, lu);
      p.events.forEach((e, k) => {
        if (e.k !== "down") return;
        downs++;
        const hit = p.events[k - 1].hit;
        const upAt = calls.find((c) => c.kind === "up" && c.at >= e.start && c.at < e.end + 1000)?.at ?? Infinity;
        const count = calls.find((c) => c.kind === "count" && c.at >= e.start && c.at < e.end);
        if (count) {
          counted++;
          // the count line is about the one down, after the knockdown's call and before the rising
          assert.equal(count.lane, e.by);
          assert.ok(count.at > hit && count.at + count.hold < upAt, `count line inside the knockdown: ${count.at} +${count.hold}, up at ${upAt}`);
        }
        if (calls.some((c) => c.kind === "down" && c.at >= hit && c.at <= hit + 400)) called++;
        if (upAt < Infinity) up++;
      });
    }
    assert.ok(downs > 300, `knockdowns sampled: ${downs}`);
    assert.ok(counted / downs >= 0.3, `the count aired on ${counted} of ${downs} knockdowns`);
    assert.ok(called / downs >= 0.95, `knockdowns called: ${called} of ${downs}`);
    assert.ok(up / downs >= 0.98, `risings called: ${up} of ${downs}`);
  });
});
