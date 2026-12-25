import assert from "node:assert/strict";
import { test } from "node:test";
import { createDuck, MAX_HOLD } from "../duck";
import { cleanName, current, DEFAULTS, jump, makeQueue, parseSaved, step } from "../playlist";
import { refuse } from "../tape";

const IDS = ["a", "b", "c", "d", "e"];
/** a repeatable stand-in for Math.random */
const dice = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test("in order, the list goes round both ways", () => {
  let q = makeQueue(IDS, false, "d");
  const heard = [current(q)];
  for (let i = 0; i < 4; i++) heard.push(current((q = step(q, 1, false))));
  assert.deepEqual(heard, ["d", "e", "a", "b", "c"]);
  assert.equal(current(step(makeQueue(IDS, false, null), -1, false)), "e");
  assert.equal(current(makeQueue(IDS, false, "gone")), "a");
  assert.equal(current(jump(q, "e")), "e");
  assert.equal(jump(q, "nope"), q);
});

test("shuffled, every song comes once a round and never twice running", () => {
  for (let seed = 1; seed < 60; seed++) {
    const r = dice(seed);
    let q = makeQueue(IDS, true, "c", r);
    assert.equal(current(q), "c", "it doesn't change the song that's on");
    const heard = [current(q)];
    for (let i = 0; i < 24; i++) heard.push(current((q = step(q, 1, true, r))));
    for (let i = 1; i < heard.length; i++) assert.notEqual(heard[i], heard[i - 1]);
    for (let i = 0; i < 25; i += 5) assert.equal(new Set(heard.slice(i, i + 5)).size, 5);
  }
});

test("what's remembered survives odd storage, field by field", () => {
  assert.deepEqual(parseSaved(null), DEFAULTS);
  for (const raw of ["", "on", "{", "[]", "null", "7"]) assert.deepEqual(parseSaved(raw), DEFAULTS, raw);
  assert.deepEqual(parseSaved('{"volume":9,"shuffle":"yes","track":"<b>","source":"x","last":{"kind":"link","link":{"service":"spotify","type":"track","id":"javascript:1"}}}'), { ...DEFAULTS, volume: 1 });
  const s = parseSaved(JSON.stringify({ volume: 0.2, shuffle: true, track: "salt-shade", source: "file", last: { kind: "file", name: "my\n\u202esong.mp3" } }));
  assert.deepEqual(s, { volume: 0.2, shuffle: true, track: "salt-shade", source: "file", last: { kind: "file", name: "my song.mp3" } });
  assert.equal(cleanName("x".repeat(400)).length, 90);
});

test("the music steps back for as long as a game needs it, and no longer", () => {
  let now = 0;
  let due: { f: () => void; at: number }[] = [];
  const d = createDuck({
    now: () => now,
    later: (f, ms) => {
      const j = { f, at: now + ms };
      due.push(j);
      return j;
    },
    drop: (j) => void (due = due.filter((x) => x !== j)),
  });
  const said: boolean[] = [];
  d.subscribe((x) => said.push(x));
  const pass = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const j = due.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!j) break;
      due = due.filter((x) => x !== j);
      now = j.at;
      j.f();
    }
    now = end;
  };

  d.duck(1);
  d.duck(0.2); // a shorter sound inside a longer one changes nothing
  pass(900);
  assert.equal(d.ducked(), true);
  pass(200);
  assert.deepEqual(said, [true, false]);

  // a spin with a win at the end of it: one dip, not two
  const up = d.hold();
  pass(3000);
  d.duck(2);
  up();
  up();
  pass(1500);
  assert.equal(d.ducked(), true);
  pass(600);
  assert.deepEqual(said, [true, false, true, false]);

  // a hold nobody lets go of
  d.hold();
  pass(MAX_HOLD * 1000 + 10);
  assert.equal(d.ducked(), false);
  for (const x of [0, -1, NaN]) d.duck(x);
  assert.equal(d.ducked(), false);
  assert.equal(due.length, 0, "no timers left behind");
});

test("only audio files of a size a phone can hold are read", () => {
  assert.equal(refuse("song.mp3", "audio/mpeg", 5e6), null);
  assert.equal(refuse("SONG.M4A", "", 5e6), null, "Windows often gives no type");
  assert.equal(refuse("take.wav", "audio/wav", 50e6), null);
  assert.match(refuse("song.mp3", "audio/mpeg", 90e6) ?? "", /too big/);
  assert.match(refuse("song.mp3", "audio/mpeg", 0) ?? "", /empty/);
  for (const [n, t] of [["page.html", "text/html"], ["clip.mp4", "video/mp4"], ["song.mp3.exe", "application/octet-stream"]]) assert.match(refuse(n, t, 1e6) ?? "", /isn't an audio file/, n);
});
