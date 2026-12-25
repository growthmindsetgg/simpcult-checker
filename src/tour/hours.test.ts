import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EMOJI, officeLine, officeMode, REACTIONS, REACTION_LABEL, seatState, STATE_EMOJI, type OfficeMode } from "./hours";
import { DESKS } from "./plan";

describe("office hours", () => {
  it("works by day, unwinds in the evening, sleeps at night", () => {
    const want: [number, OfficeMode][] = [
      [0, "night"],
      [3, "night"],
      [6, "night"],
      [7, "day"],
      [12, "day"],
      [17, "day"],
      [18, "evening"],
      [22, "evening"],
      [23, "night"],
    ];
    for (const [h, m] of want) assert.equal(officeMode(h), m, `${h}:00`);
  });
  it("takes odd hours in its stride", () => {
    assert.equal(officeMode(24), "night");
    assert.equal(officeMode(-1), "night");
    assert.equal(officeMode(17.99), "day");
    assert.equal(officeMode(36), "day");
  });
  it("every desk has a state at every hour, and the same one each time", () => {
    for (const mode of ["day", "evening", "night"] as const)
      for (let i = 0; i < DESKS.length; i++) {
        const s = seatState(mode, i);
        assert.equal(s, seatState(mode, i));
        assert.ok(EMOJI[STATE_EMOJI[s]], s);
      }
  });
  it("someone works by day, someone dances in the evening, most sleep at night and one stays up", () => {
    const all = (m: OfficeMode) => DESKS.map((_, i) => seatState(m, i));
    assert.ok(all("day").filter((s) => s === "working").length >= 3);
    assert.ok(!all("day").includes("sleeping"));
    assert.ok(all("evening").includes("dancing") && all("evening").includes("walking"));
    assert.equal(all("night").filter((s) => s !== "sleeping").length, 1);
  });
  it("every reaction has a label and a picture", () => {
    for (const r of REACTIONS) assert.ok(REACTION_LABEL[r] && EMOJI[r]);
  });
  it("says the visitor's own time", () => {
    assert.match(officeLine("night", "01:20"), /01:20/);
    assert.match(officeLine("day", "09:00"), /at work/);
  });
});
