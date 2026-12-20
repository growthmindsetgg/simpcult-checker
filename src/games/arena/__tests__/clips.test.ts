/**
 * The recorded voice's planning (ui/clips.ts, v0.7): how a commentary line is said from the
 * library's clips.
 *  - a whole recording of the exact line wins;
 *  - otherwise the template's recorded parts in order, each hole's value at its spot (start, middle,
 *    end), another spot of the same value when that one wasn't recorded;
 *  - anything missing (the template, its seat, a value) means the library can't say the line: null;
 *  - a whole show is covered only when every line is (planShow), so a show is never half recorded;
 *  - template ids are FNV-1a of the template text, as the offline renderer computes them.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightCalls, type Call } from "../commentary";
import { lineupFor, fightScriptV6, specialtiesOf } from "../engine";
import { planClips, planMs, planShow, tplId, XFADE_MS, type ClipManifest, type Part, type Seg } from "../ui/clips";

const call = (tpl: string, vars: Record<string, string>, text: string, voice: "pbp" | "colour" = "pbp"): Pick<Call, "text" | "voice" | "line"> => ({ text, voice, line: { tpl, vars } });

const T = "{A} lands a {kind}!";
const M: ClipManifest = {
  version: 1,
  voices: { pbp: "aiden", colour: "serena" },
  sprites: ["s0.mp3", "s1.mp3"],
  lines: {
    [tplId(T)]: { pbp: { parts: [{ hole: "a" }, [0, 100, 400], { hole: "kind" }, [0, 600, 200]] } },
    [tplId("What a night.")]: { colour: { parts: [[1, 0, 900]] } },
    [tplId("And {b} is down")]: { pbp: { parts: [[0, 2000, 500], { hole: "b" }] } },
  },
  values: {
    pbp: {
      a: { Zen: { start: [1, 1000, 300], mid: [1, 1400, 280] }, Brick: { mid: [1, 2000, 310] } },
      kind: { hook: { mid: [1, 3000, 250] } },
      b: { Spike: { end: [1, 4000, 330] } },
    },
  },
  whole: { [`${tplId(T)}|pbp|Zen lands a jab!`]: [0, 5000, 1200] },
};

describe("saying a line from the recordings", () => {
  it("template ids are FNV-1a over the template's text, 8 hex digits", () => {
    assert.equal(tplId(""), "811c9dc5");
    assert.equal(tplId("a"), "e40c292c");
    assert.match(tplId(T), /^[0-9a-f]{8}$/);
  });

  it("a whole recording of the exact line wins", () => {
    assert.deepEqual(planClips(M, call(T, { a: "Zen", kind: "jab" }, "Zen lands a jab!")), [[0, 5000, 1200]]);
  });

  it("otherwise the template's parts, each value at its spot", () => {
    assert.deepEqual(planClips(M, call(T, { a: "Zen", kind: "hook" }, "Zen lands a hook!")), [
      [1, 1000, 300],
      [0, 100, 400],
      [1, 3000, 250],
      [0, 600, 200],
    ]);
    // the value closes the line: its end clip
    assert.deepEqual(planClips(M, call("And {b} is down", { b: "Spike" }, "And Spike is down")), [
      [0, 2000, 500],
      [1, 4000, 330],
    ]);
  });

  it("a value not recorded at its spot uses another spot of the same value", () => {
    assert.deepEqual(planClips(M, call(T, { a: "Brick", kind: "hook" }, "Brick lands a hook!"))?.[0], [1, 2000, 310]);
  });

  it("anything missing: the library can't say the line", () => {
    assert.equal(planClips(M, call(T, { a: "Velvet", kind: "hook" }, "Velvet lands a hook!")), null, "a value with no clip");
    assert.equal(planClips(M, call(T, { a: "Zen", kind: "hook" }, "Zen lands a hook!", "colour")), null, "no recording for that seat");
    assert.equal(planClips(M, call("Not in the library.", {}, "Not in the library.")), null, "an unknown template");
    assert.equal(planClips(M, { text: "No template", voice: "pbp" }), null, "a call with no template");
    assert.deepEqual(planClips(M, call("What a night.", {}, "What a night.", "colour")), [[1, 0, 900]], "the analyst's own recording");
  });

  it("a plan's length takes the crossfades off", () => {
    const segs: Seg[] = [
      [0, 0, 400],
      [0, 0, 300],
      [0, 0, 300],
    ];
    assert.equal(planMs(segs), 1000 - 2 * XFADE_MS);
    assert.equal(planMs([]), 0);
  });

  it("a show is covered only when every line is", () => {
    const lu = lineupFor("chog-fight", createHash("sha256").update("clips-lineup").digest("hex"));
    const s = fightScriptV6(new Uint8Array(createHash("sha256").update("clips-show").digest()), 0, specialtiesOf(lu));
    const calls = fightCalls(s, lu);
    assert.ok(calls.length > 10);
    // a library with every template of this show recorded whole for its seat (and its values at every spot)
    const lines: Record<string, Partial<Record<"pbp" | "colour", { parts: Part[] }>>> = {};
    const values: Record<string, Record<string, Record<string, Partial<Record<"start" | "mid" | "end", Seg>>>>> = {};
    let off = 0;
    for (const c of calls) {
      const seat = c.voice ?? "pbp";
      const id = tplId(c.line!.tpl);
      const parts: Part[] = c.line!.tpl.split(/\{([A-Za-z]+)\}/).flatMap((p, i): Part[] => (i % 2 ? [{ hole: p[0].toLowerCase() + p.slice(1) }] : p ? [[0, (off += 500), 400]] : []));
      (lines[id] ??= {})[seat] = { parts };
      for (const [h, v] of Object.entries(c.line!.vars)) ((values[seat] ??= {})[h] ??= {})[v] = { mid: [0, (off += 500), 300] };
    }
    const full: ClipManifest = { version: 1, voices: { pbp: "aiden" }, sprites: ["x.mp3"], lines, values };
    const all = planShow(full, calls);
    assert.equal(all.missing.length, 0);
    assert.equal(all.plans.size, calls.length);
    // take one template away: that line is missing, so the show isn't covered
    const gone = tplId(calls[3].line!.tpl);
    const less: ClipManifest = { ...full, lines: Object.fromEntries(Object.entries(lines).filter(([k]) => k !== gone)) };
    assert.ok(planShow(less, calls).missing.length >= 1);
  });
});
