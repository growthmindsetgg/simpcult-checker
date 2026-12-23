/**
 * The HD voice (ui/voice): hidden and silent until it's shipped, nothing asked for before the click,
 * and every way it can go wrong ends with the device's own voice saying the line. The browser parts
 * (the runtime, the audio clock) are stand-ins here.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it, mock } from "node:test";
import type { HdRuntime, HdTts } from "../ui/voice/hd";

const store = new Map<string, string>([["simp-hd-dev", "1"]]);
const clock = { t: 1000 };
mock.timers.enable({ apis: ["setTimeout"] });
Object.defineProperty(globalThis, "performance", { value: { now: () => clock.t }, configurable: true });
Object.assign(globalThis, {
  window: { setTimeout, clearTimeout, location: { href: "https://example.test/games/live" }, addEventListener() {}, matchMedia: () => ({ matches: false }) },
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  Worker: class {},
  AudioContext: class {},
});
Object.defineProperty(globalThis, "navigator", { value: { hardwareConcurrency: 8 }, configurable: true });

const { HD } = await import("../ui/voice/config");
const { hdDeps, hdOn, hdRate, hdSay, hdSnapshot, resampler, setHd } = await import("../ui/voice/hd");

const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
/** time passes: the page's clock and the audio clock together */
const advance = async (ms: number) => {
  for (let left = ms; left > 0; left -= 10) {
    clock.t += 10;
    audio.currentTime += 0.01;
    mock.timers.tick(10);
    await flush();
  }
};
const audio = {
  currentTime: 0,
  state: "running",
  destination: {},
  played: [] as { at: number; n: number; stopped?: number }[],
  resume: async () => {},
  createGain: () => ({ gain: { value: 1, setTargetAtTime() {} }, connect() {} }),
  createBuffer: (_c: number, n: number) => ({ n, getChannelData: () => ({ set() {} }) }),
  createBufferSource: () => {
    const src = { buffer: null as unknown as { n: number }, connect() {}, onended: null, start: (at: number) => void audio.played.push((rec = { at, n: src.buffer.n })), stop: (at: number) => void (rec.stopped = at) };
    let rec: (typeof audio.played)[number];
    return src;
  },
};
const PIECE = 1920; // 80 ms
const loud = (n = PIECE) => new Float32Array(n).fill(0.3);
/** the stand-in voice: the pieces of the next line, each after a wait (ms) */
let line: { wait: number; pcm: Float32Array }[] = [];
let asked: { url?: string; texts: string[]; disposed: number } = { texts: [], disposed: 0 };
let runtimeFails = false;
const tts: HdTts = {
  async *stream(text, { signal }) {
    asked.texts.push(text);
    for (const p of line) {
      if (p.wait) await new Promise<void>((r) => setTimeout(r, p.wait));
      if (signal?.aborted) return;
      yield p.pcm;
    }
  },
  dispose: () => void asked.disposed++,
};
hdDeps.audio = () => audio as unknown as AudioContext;
hdDeps.runtime = async (url) => {
  asked.url = url;
  if (runtimeFails) throw new Error("404");
  return { PhononTTS: { load: async (o) => (o.onProgress({ file: "weights", loaded: HD.bytes / 2 }), tts) } } as HdRuntime;
};
const on = async () => {
  setHd(false);
  line = [{ wait: 0, pcm: loud(24_000) }];
  runtimeFails = false;
  asked = { texts: [], disposed: 0 };
  setHd(true);
  await flush();
  assert.equal(hdSnapshot().state, "on");
  audio.played = [];
};
const said = (text: string, over: { rate?: number } = {}) => {
  const log: string[] = [];
  const job = hdSay(text, { booth: "boxing", seat: "colour", rate: over.rate ?? 1.04, volume: 0.9, onStart: () => log.push("start"), onEnd: () => log.push("end"), onFail: () => log.push("fail") });
  return { log, job };
};

describe("the HD voice", () => {
  it("is not shipped: the flag is off, and the repo carries none of its files", () => {
    assert.equal(HD.shipped, false);
    assert.equal(existsSync("public/voice"), false);
    assert.ok(!/phonon/.test(readFileSync("package.json", "utf8")));
    // our own origin only, never a third party
    assert.match(HD.base, /^\/[a-z]/);
  });

  it("asks for nothing before the click, then loads from our own origin and comes on", async () => {
    assert.deepEqual(hdSnapshot(), { state: "off", progress: 0, why: "" });
    assert.equal(asked.url, undefined);
    assert.equal(hdOn(), false);
    await on();
    assert.equal(asked.url, "https://example.test/voice/phonon/runtime/index.js");
    assert.equal(hdOn(), true);
    assert.deepEqual(asked.texts, [HD.testLine], "one unheard line, to see the device keeps up");
    setHd(false);
    assert.equal(hdOn(), false);
    assert.equal(asked.disposed, 1, "off frees it");
  });

  it("says a line as one unbroken sound, without the model's own silence at the ends", async () => {
    await on();
    line = [
      { wait: 40, pcm: new Float32Array(PIECE) },
      { wait: 20, pcm: loud() },
      { wait: 20, pcm: loud() },
      { wait: 20, pcm: new Float32Array(PIECE) },
      { wait: 20, pcm: new Float32Array(PIECE * 7) },
    ];
    const { log } = said("Too close to call.");
    await advance(100);
    assert.deepEqual(log, []);
    await advance(150);
    assert.deepEqual(log, ["start"]);
    const p = audio.played;
    assert.ok(p.length >= 3);
    for (let i = 1; i < p.length; i++) assert.ok(Math.abs(p[i].at - (p[i - 1].at + p[i - 1].n / HD.sampleRate)) < 1e-9, "each piece starts where the last one ends");
    await advance(200);
    assert.deepEqual(log, ["start", "end"], "over with its last word, not 0.6 s of silence later");
  });

  it("hands a line it can't start in time to the device's voice, and after two in a row switches itself off", async () => {
    await on();
    line = [{ wait: 5000, pcm: loud() }];
    const a = said("Saber lands.");
    await advance(HD.firstMs + 20);
    assert.deepEqual(a.log, ["fail"]);
    assert.equal(hdOn(), true);
    const b = said("Saber lands again.");
    await advance(HD.firstMs + 20);
    assert.deepEqual(b.log, ["fail"]);
    assert.equal(hdSnapshot().state, "failed");
    assert.match(hdSnapshot().why, /too slow/);
    assert.equal(hdOn(), false);
  });

  it("gives the next line a longer head start after one with a hole in it", async () => {
    await on();
    const leadOf = async () => {
      audio.played = [];
      const t = audio.currentTime;
      const { log } = said("Ember lands.");
      await advance(1500);
      assert.deepEqual(log, ["start", "end"]);
      return audio.played[0].at - t;
    };
    line = [{ wait: 0, pcm: loud() }, { wait: 400, pcm: loud() }];
    const first = await leadOf();
    line = [{ wait: 0, pcm: loud() }];
    assert.ok((await leadOf()) > first * 1.5);
    assert.equal(hdOn(), true, "one hole is no reason to give up");
  });

  it("stops at once when the line is cut off, and never reports it as said", async () => {
    await on();
    line = Array.from({ length: 20 }, () => ({ wait: 10, pcm: loud() }));
    const { log, job } = said("The thing about Ember is");
    await advance(200);
    job.cancel();
    const n = audio.played.length;
    await advance(2000);
    assert.deepEqual(log, ["start"]);
    assert.equal(audio.played.length, n);
    assert.ok(audio.played.at(-1)!.stopped! > 0);
    assert.equal(hdOn(), true);
  });

  it("keeps the device's voice while the page's sound is still locked, without giving up", async () => {
    await on();
    audio.state = "suspended";
    for (let i = 0; i < 3; i++) {
      const { log } = said("Ember lands.");
      await advance(20);
      assert.deepEqual(log, ["fail"]);
    }
    assert.equal(hdOn(), true);
    audio.state = "running";
  });

  it("says so when it can't be loaded, or the download stalls, or the device is too slow", async () => {
    setHd(false);
    runtimeFails = true;
    setHd(true);
    await flush();
    assert.equal(hdSnapshot().state, "failed");
    runtimeFails = false;
    const runtime = hdDeps.runtime;
    hdDeps.runtime = () => new Promise(() => {});
    setHd(true);
    await advance(HD.stallMs + 50);
    assert.equal(hdSnapshot().state, "failed");
    hdDeps.runtime = runtime;
    line = [{ wait: 900, pcm: loud(24_000) }];
    setHd(true);
    await advance(1200);
    assert.match(hdSnapshot().why, /too slow/);
  });

  it("lifts the pace a little with the moment, as one continuous signal", () => {
    assert.equal(hdRate(1.04), 1);
    assert.ok(hdRate(1.17) > 1.04 && hdRate(1.4) <= HD.rate[1] && hdRate(0.5) >= HD.rate[0]);
    const wave = (n: number, from = 0) => Float32Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 200 * (i + from)) / HD.sampleRate));
    const at = resampler(1.05);
    const out: number[] = [];
    for (let i = 0; i < 10; i++) out.push(...at(wave(PIECE, i * PIECE)));
    assert.ok(Math.abs(out.length - (PIECE * 10) / 1.05) < 5);
    const step = (2 * Math.PI * 200 * 1.05) / HD.sampleRate;
    for (let i = 1; i < out.length; i++) assert.ok(Math.abs(out[i] - out[i - 1]) < step * 1.05, `no click at ${i}`);
    assert.deepEqual([...resampler(1)(wave(10))], [...wave(10)]);
  });
});
