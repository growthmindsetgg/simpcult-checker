import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { hand, room } from "./visit";

const phase = () => room.get().phase;

describe("the visit to the 3D room", () => {
  beforeEach(() => {
    room.leave();
    room.set({ phase: "old", at: 0, lost: false, failed: false });
    hand.u = hand.now = 0;
    hand.straight = hand.trip = false;
  });

  it("starts with the old scene, and a drag or the switch asks for the room", () => {
    assert.equal(phase(), "old");
    room.open();
    assert.equal(phase(), "coming");
  });

  it("goes straight to a place when the switch asks", () => {
    room.enter(12);
    assert.equal(phase(), "coming");
    assert.equal(hand.u, 12);
    assert.equal(hand.straight, true);
  });

  it("gives up without a trace while the code is still on its way", () => {
    room.enter(12);
    room.leave();
    assert.equal(phase(), "old");
    assert.equal(hand.u, 0);
  });

  it("tidies up first when the room was already being built", () => {
    room.open();
    room.set({ phase: "making" });
    room.leave();
    assert.equal(phase(), "cleared");
  });

  it("fades out from the live room, and the next drag starts from the old scene", () => {
    room.open();
    room.set({ phase: "live", at: 3 });
    hand.u = 3;
    room.leave();
    assert.equal(phase(), "closing");
    assert.equal(room.get().at, 0);
    assert.equal(hand.u, 0);
  });

  it("comes back by itself when asked again while it was closing", () => {
    room.open();
    room.set({ phase: "live" });
    room.leave();
    room.enter(2);
    assert.equal(phase(), "closing");
    room.set({ phase: "cleared" });
    room.set({ phase: "old" });
    assert.equal(phase(), "coming");
    assert.equal(hand.u, 2);
  });

  it("forgets that wish when the visitor goes back once more", () => {
    room.open();
    room.set({ phase: "live" });
    room.leave();
    room.open();
    room.leave();
    room.set({ phase: "cleared" });
    room.set({ phase: "old" });
    assert.equal(phase(), "old");
  });

  it("forgets it too when the visitor goes to another page", () => {
    room.open();
    room.set({ phase: "live" });
    room.leave();
    room.open();
    // what HeroStage does when it goes
    room.leave();
    room.set({ phase: "old", at: 0, failed: false });
    assert.equal(phase(), "old");
    assert.equal(hand.u, 0);
  });

  it("is not offered again once the graphics chip gave up", () => {
    room.set({ lost: true });
    room.enter(4);
    assert.equal(phase(), "old");
    assert.equal(hand.u, 0);
  });

  it("may be asked for again after a failed download", () => {
    room.set({ failed: true });
    room.open();
    assert.equal(phase(), "coming");
    assert.equal(room.get().failed, false);
  });

  it("tells those who listen only when something changed", () => {
    let calls = 0;
    const stop = room.subscribe(() => calls++);
    room.set({ phase: "old" });
    assert.equal(calls, 0);
    room.open();
    assert.equal(calls, 1);
    stop();
    room.leave();
    assert.equal(calls, 1);
  });

  it("travels the short way round the ring", () => {
    hand.now = 12;
    room.travel(1);
    assert.ok(Math.abs(hand.u - 12) < 7, `went from 12 to ${hand.u}`);
  });
});
