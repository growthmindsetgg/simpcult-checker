import assert from "node:assert/strict";
import { test } from "node:test";
import { hertz, KIT, roomEar, string } from "../samples";
import { loopSeconds, loudest, sectionCount, sectionHits, sectionSeconds, SONGS } from "../score";
import { STATION } from "../station";

test("the list on screen is the list that plays", () => {
  assert.ok(SONGS.length >= 5);
  assert.deepEqual(STATION.map((s) => s.id), SONGS.map((s) => s.id));
  assert.equal(new Set(STATION.map((s) => s.title)).size, STATION.length);
});

for (const s of SONGS) {
  test(`${s.id}: a loop of 60 to 100 seconds, cut into whole sections`, () => {
    const secs = loopSeconds(s);
    assert.ok(secs >= 60 && secs <= 100, `${secs}`);
    assert.ok(Number.isInteger(sectionCount(s)));
    assert.ok(Math.abs(sectionCount(s) * sectionSeconds(s) - secs) < 1e-9, "no gap or overlap at the join");
    for (let k = 0; k < sectionCount(s); k++) {
      const hits = sectionHits(s, k);
      assert.ok(hits.length > 8, `section ${k} has music in it`);
      for (const h of hits) {
        // a note may lean a hair ahead of the beat, never out of its section
        assert.ok(h.at > -0.1 && h.at < s.section * 4, `${h.voice} at ${h.at}`);
        assert.ok(Number.isFinite(h.note) && h.vel > 0 && h.vel <= 1.2 && Math.abs(h.pan) <= 1, `${h.voice} ${h.vel} ${h.pan}`);
      }
      assert.deepEqual(sectionHits(s, k), hits, "the same every time round");
    }
  });
  test(`${s.id}: far from clipping`, () => {
    // see `loudest`: the real peak, measured, is about a quarter to a third of this
    const top = loudest(s);
    assert.ok(top > 1 && top < 2.9, `${top}`);
  });
}

test("the band's own recordings stay inside full scale and end in silence", () => {
  const rate = 24000;
  const takes: [string, Float32Array][] = [...Object.entries(KIT).map(([k, f]): [string, Float32Array] => [k, f(rate)]), ["string", string(rate, 45, 2, 0.5, 2, 7)], ["room", roomEar(rate, 1.6, 3)]];
  for (const [name, d] of takes) {
    let top = 0;
    for (const v of d) top = Math.max(top, Math.abs(v));
    assert.ok(top > 0.05 && top <= 1, `${name} peaks at ${top}`);
    assert.ok(Math.abs(d[d.length - 1]) < 0.02, `${name} ends with a click`);
  }
});

test("a plucked string sounds the note it was asked for", () => {
  const rate = 24000;
  for (const note of [33, 45, 57, 69]) {
    const d = string(rate, note, 1.5, 0.5, 3, 5);
    // how well the sound lines up with itself one period later, tried a little to each side
    const f = hertz(note);
    const fit = (hz: number) => {
      const lag = (rate / hz) * 8;
      const whole = Math.floor(lag);
      const part = lag - whole;
      let sum = 0;
      for (let i = 6000; i < 20000; i++) sum += d[i] * (d[i + whole] * (1 - part) + d[i + whole + 1] * part);
      return sum;
    };
    const at = fit(f);
    for (const cents of [-40, 40]) assert.ok(at > fit(f * 2 ** (cents / 1200)), `note ${note} is nearer ${cents} cents off`);
  }
});
