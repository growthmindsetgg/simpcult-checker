/**
 * The HD voice (v0.7.5, a prototype that is switched OFF for everyone): the commentary spoken by a
 * small open neural voice that runs in the browser, on the viewer's own processor. Every line is
 * still made live, as the show goes: nothing is recorded, nothing is sent anywhere.
 *
 * The voice is Phonon 31M (Gradium; model, voices and runtime all Apache-2.0 or MIT). Why this one,
 * what was measured, and what has to be put in place before `shipped` can be true:
 * docs/v0.7/voice.md, "The HD voice".
 */
import type { BoothId } from "../delivery";

export type HdVoiceId = "lead" | "woman" | "second";

export const HD = {
  /**
   * false: the switch isn't rendered, and no file of the HD voice is ever asked for. Before turning
   * this on: the files must be under `base` on our own origin (they are not in the repo), and
   * next.config.ts must allow WebAssembly ('wasm-unsafe-eval' in the production script-src).
   */
  shipped: false as boolean,
  /** where the runtime, the model and the voices are served from: our own origin, never a third party */
  base: "/voice/phonon/",
  runtime: "runtime/index.js",
  model: { weights: "model/model.q8.gguf", tokenizer: "model/tokenizer.json", config: "model/config.json" },
  /** the three people in the booths */
  voices: {
    lead: { name: "Sterling", file: "voices/sterling.safetensors" },
    woman: { name: "Harper", file: "voices/harper.safetensors" },
    second: { name: "Easton", file: "voices/easton.safetensors" },
  } as Readonly<Record<HdVoiceId, { name: string; file: string }>>,
  /** the American lead calls every game; Kat and Fiona are the woman's voice, Leon the second man's */
  crew: {
    race: { pbp: "lead", colour: "woman" },
    fightNight: { pbp: "lead", colour: "woman" },
    boxing: { pbp: "lead", colour: "second" },
  } as Readonly<Record<BoothId, { pbp: HdVoiceId; colour: HdVoiceId }>>,
  /** the whole download (bytes), for the progress figure, and what the button says it is (runtime included) */
  bytes: 65_563_361,
  sizeLabel: "71 MB",
  sampleRate: 24_000,
  /**
   * The processor, not the graphics card: the 3D show already has the graphics card, and one
   * processor thread is fast enough (docs/v0.7/voice.md).
   */
  device: "cpu" as "cpu" | "webgpu" | "auto",
  /** no download progress for this long (ms): give up */
  stallMs: 20_000,
  /** a line that hasn't started this long (ms) after it was asked for goes to the device's own voice */
  firstMs: 700,
  /**
   * The head start (ms) a line's first piece gets, so a slow piece after it (the 3D scene warming up
   * next to it) doesn't leave a hole. It starts at the first figure, grows by `leadUp` after a line
   * with a hole in it, up to the last figure, and shrinks back by `leadDown` with every clean one.
   */
  leadMs: [140, 450] as readonly [number, number],
  leadUp: 1.8,
  leadDown: 0.92,
  /** slower than this at the test line (making time ÷ speaking time) is too slow for a live call */
  maxLoad: 0.75,
  /** this many troubled lines in a row (late, or broken up even with the longest head start) and the HD voice switches itself off */
  maxStrikes: 2,
  /** samples below this are silence: a line is said without the model's own silence at both ends (its tail is about 0.6 s) */
  silence: 0.012,
  /** the model has no control for emotion: the pace only lifts a little with the moment (and the pitch with it) */
  rate: [0.98, 1.06] as readonly [number, number],
  /** how much of the delivery's pace above a steady line's becomes that lift */
  rateShare: 0.45,
  steadyRate: 1.04,
  /** loudness next to the device voices */
  gain: 1,
  testLine: "Round one, and here we go!",
};
