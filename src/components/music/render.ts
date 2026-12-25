/**
 * House radio's band: turns a section of a song (score.ts) into an AudioBuffer.
 *
 * It is rendered by an OfflineAudioContext, which the browser runs on a thread of its own, so a spin
 * or a round never waits for the music. What has to happen here (making the drum hits, wiring up the
 * notes) is done in slices of a few milliseconds with a rest in between (`rest`). One section at a
 * time, about twenty seconds of music, at 24 kHz: nothing in these songs lives above 12, and it halves
 * the memory. A section rings on for `TAIL` seconds past its length; the player lays the next one over
 * that, so a loop has no seam to hear.
 */
import { KIT, hertz, roomEar, string, type Drum } from "./samples";
import { TAIL, beatSeconds, sectionHits, sectionSeconds, type Hit, type Song } from "./score";

export const RATE = 24000;
/** the longest this may keep the page busy at a stretch (ms) */
const SLICE = 5;

type Kitbag = { get: (key: string, make: () => Float32Array) => AudioBuffer };

const rest = () => new Promise<void>((r) => setTimeout(r, 0));

/** section `n` of a song; `gone()` says nobody wants it any more */
export async function renderSection(song: Song, n: number, gone: () => boolean = () => false): Promise<AudioBuffer | null> {
  const secs = sectionSeconds(song);
  const ac = new OfflineAudioContext(2, Math.ceil((secs + TAIL) * RATE), RATE);
  const beat = beatSeconds(song);

  // ── the desk ──
  const out = ac.createGain();
  out.gain.setValueAtTime(song.gain, 0);
  // whatever still rings at the very end of the tail is let go, never cut
  out.gain.setValueAtTime(song.gain, secs + TAIL - 0.6);
  out.gain.linearRampToValueAtTime(0, secs + TAIL - 0.02);
  out.connect(ac.destination);
  const tone = ac.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = song.tone;
  tone.Q.value = 0.5;
  let band: AudioNode = tone;
  if (song.wow > 0) {
    // a worn tape: the whole band's pitch leans a few cents either way, whole turns per section so the join agrees
    const reel = ac.createDelay(0.05);
    reel.delayTime.value = 0.012;
    for (const [hz, depth] of [
      [Math.round(0.45 * secs) / secs, 0.0011],
      [Math.round(5.2 * secs) / secs, 0.00006],
    ]) {
      const o = ac.createOscillator();
      o.frequency.value = hz;
      const g = ac.createGain();
      g.gain.value = depth * song.wow;
      o.connect(g).connect(reel.delayTime);
      o.start();
    }
    tone.connect(reel);
    band = reel;
  }
  band.connect(out);

  const room = ac.createConvolver();
  const air = ac.createBuffer(2, Math.round(RATE * 1.5), RATE);
  air.copyToChannel(roomEar(RATE, 1.5, 7) as Float32Array<ArrayBuffer>, 0);
  await rest();
  air.copyToChannel(roomEar(RATE, 1.5, 8) as Float32Array<ArrayBuffer>, 1);
  room.buffer = air;
  const toRoom = ac.createGain();
  toRoom.gain.value = song.room;
  toRoom.connect(room).connect(out);

  const echo = ac.createDelay(3);
  echo.delayTime.value = song.echo.beats * beat;
  const back = ac.createGain();
  back.gain.value = song.echo.back;
  const dark = ac.createBiquadFilter();
  dark.type = "lowpass";
  dark.frequency.value = 2600;
  dark.Q.value = 0.5;
  const toEcho = ac.createGain();
  toEcho.gain.value = song.echo.level;
  toEcho.connect(echo).connect(dark).connect(out);
  dark.connect(back).connect(echo);

  // what leans away from the kick
  const lean = ac.createGain();
  if (song.pump > 0) {
    const g = lean.gain;
    g.setValueAtTime(1, 0);
    for (let q = 0; q < song.section * 4; q++) {
      const t = q * beat;
      g.setValueAtTime(1, t);
      g.linearRampToValueAtTime(1 - song.pump, t + 0.014);
      g.linearRampToValueAtTime(1, t + Math.min(0.34, beat * 0.62));
    }
  }
  lean.connect(tone);

  const bag = new Map<string, AudioBuffer>();
  const kit: Kitbag = {
    get(key, make) {
      let b = bag.get(key);
      if (!b) {
        const d = make();
        b = ac.createBuffer(1, d.length, RATE);
        b.copyToChannel(d as Float32Array<ArrayBuffer>, 0);
        bag.set(key, b);
      }
      return b;
    },
  };

  // ── the notes ──
  let from = performance.now();
  for (const h of sectionHits(song, n)) {
    if (performance.now() - from > SLICE) {
      await rest();
      if (gone()) return null;
      from = performance.now();
    }
    note(ac, kit, h, h.at * beat, h.len * beat, { dry: tone, lean, toRoom, toEcho });
  }
  await rest();
  if (gone()) return null;
  return ac.startRendering();
}

type Desk = { dry: AudioNode; lean: AudioNode; toRoom: AudioNode; toEcho: AudioNode };
/** how much of each sound goes to the room and the echo; the low end stays dry and in the middle */
const SENDS: Partial<Record<Hit["voice"], [room: number, echo: number]>> = {
  keys: [0.6, 0.25],
  vibes: [0.9, 0.8],
  bell: [0.8, 0.9],
  nylon: [0.7, 0.3],
  upright: [0.12, 0],
  arp: [0.5, 0.8],
  stab: [0.5, 1],
  pad: [0.5, 0],
  flute: [1, 0.5],
  lead: [0.7, 0.7],
  kick: [0.05, 0],
  snare: [0.35, 0],
  gated: [0.9, 0],
  rim: [0.7, 0.2],
  clap: [0.7, 0.1],
  hat: [0.1, 0],
  openhat: [0.2, 0],
  ride: [0.4, 0],
  shaker: [0.25, 0],
  brush: [0.35, 0],
};

function note(ac: OfflineAudioContext, kit: Kitbag, h: Hit, t: number, len: number, desk: Desk) {
  const { voice, vel } = h;
  // the player starts every section on the beat: a note can't begin before it
  const at = Math.max(0, t);
  const amp = ac.createGain();
  let end: AudioNode = amp;
  if (h.pan) {
    const p = ac.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, h.pan));
    amp.connect(p);
    end = p;
  }
  end.connect(voice === "pad" || voice === "stab" || voice === "sub" || voice === "keys" ? desk.lean : desk.dry);
  const send = SENDS[voice];
  if (send) {
    for (const [level, to] of [
      [send[0], desk.toRoom],
      [send[1], desk.toEcho],
    ] as const) {
      if (level <= 0) continue;
      const g = ac.createGain();
      g.gain.value = level;
      end.connect(g).connect(to);
    }
  }

  const osc = (type: OscillatorType, hz: number, level: number, to: AudioNode, stop: number, detune = 0) => {
    const o = ac.createOscillator();
    o.type = type;
    o.frequency.value = hz;
    o.detune.value = detune;
    const g = ac.createGain();
    g.gain.value = level;
    o.connect(g).connect(to);
    o.start(at);
    o.stop(stop);
    return { o, g };
  };
  const shot = (b: AudioBuffer, rate = 1) => {
    const src = ac.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = rate;
    src.connect(amp);
    src.start(at);
    return src;
  };
  /** up in `a`, down to `to` of it over `fall`, and gone after `hold` */
  const shape = (a: number, to: number, fall: number, hold: number, off: number) => {
    const g = amp.gain;
    g.setValueAtTime(0, at);
    g.linearRampToValueAtTime(vel, at + a);
    g.setTargetAtTime(vel * to, at + a, fall);
    if (hold !== Infinity) g.setTargetAtTime(0, at + Math.max(a, hold), off);
  };
  const f = h.note ? hertz(h.note) : 0;

  switch (voice) {
    case "keys": {
      // an electric piano: a sine bent by another at its own pitch, hard at first; and the tine's ping
      const stop = at + len + 1.4;
      const { o } = osc("sine", f, 0.86, amp, stop);
      const mod = osc("sine", f, 0, o.frequency as unknown as AudioNode, stop);
      const bite = f * (0.55 + 3.2 * Math.min(0.2, vel));
      mod.g.gain.setValueAtTime(bite, at);
      mod.g.gain.setTargetAtTime(bite * 0.22, at, 0.35);
      const tine = osc("sine", f * 4.02, 0, amp, at + 0.5);
      tine.g.gain.setValueAtTime(0.13, at);
      tine.g.gain.setTargetAtTime(0, at + 0.004, 0.07);
      shape(0.008, 0.42, 0.75, len, 0.16);
      break;
    }
    case "vibes": {
      const stop = at + 3;
      osc("sine", f, 1, amp, stop);
      const bar = osc("sine", f * 3.98, 0, amp, at + 0.8);
      bar.g.gain.setValueAtTime(0.13, at);
      bar.g.gain.setTargetAtTime(0, at + 0.004, 0.11);
      shape(0.004, 0, 0.72, Infinity, 0);
      break;
    }
    case "bell": {
      // the music box from the first Simp Radio loop
      const stop = at + len + 2.4;
      osc("sine", f, 1, amp, stop);
      osc("sine", f * 2, 0.18, amp, stop);
      shape(0.006, 0, 0.42 + len * 0.14, Infinity, 0);
      break;
    }
    case "nylon": {
      const secs = Math.min(2.2, Math.max(1.1, len + 0.6));
      shot(kit.get(`n${h.note}-${secs > 1.6 ? 1 : 0}`, () => string(RATE, h.note, secs > 1.6 ? 2.2 : 1.6, 0.62, 2.1, h.note)));
      amp.gain.setValueAtTime(vel, at);
      amp.gain.setTargetAtTime(0, at + len + 0.25, 0.13);
      break;
    }
    case "upright": {
      shot(kit.get(`u${h.note}`, () => string(RATE, h.note, 1.5, 0.93, 2.6, 100 + h.note)));
      amp.gain.setValueAtTime(vel, at);
      amp.gain.setTargetAtTime(0, at + len, 0.06);
      break;
    }
    case "arp":
    case "stab": {
      // a synth note through a filter that shuts as it's heard
      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.Q.value = 1;
      const open = voice === "arp" ? 2600 : 1900;
      lp.frequency.setValueAtTime(open, at);
      lp.frequency.setTargetAtTime(voice === "arp" ? 700 : 520, at, voice === "arp" ? 0.07 : 0.11);
      lp.connect(amp);
      const stop = at + 1.4;
      osc("sawtooth", f, 0.62, lp, stop, -5);
      osc(voice === "arp" ? "square" : "sawtooth", f, voice === "arp" ? 0.25 : 0.62, lp, stop, 6);
      shape(0.004, 0, voice === "arp" ? 0.13 : 0.2, Infinity, 0);
      break;
    }
    case "pad": {
      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.Q.value = 0.6;
      lp.frequency.setValueAtTime(650, at);
      lp.frequency.linearRampToValueAtTime(1250, at + len * 0.5);
      lp.frequency.linearRampToValueAtTime(700, at + len + 0.6);
      lp.connect(amp);
      const stop = at + len + 2.6;
      osc("sawtooth", f, 0.7, lp, stop, -7);
      osc("sawtooth", f, 0.7, lp, stop, 7);
      osc("sine", f, 0.3, lp, stop);
      const g = amp.gain;
      g.setValueAtTime(0, at);
      g.linearRampToValueAtTime(vel, at + Math.min(0.5, len * 0.3));
      g.setTargetAtTime(0, at + len, 0.42);
      break;
    }
    case "flute":
    case "lead": {
      const stop = at + len + 0.7;
      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.Q.value = 0.7;
      lp.frequency.value = voice === "flute" ? 2600 : 2300;
      lp.connect(amp);
      const parts =
        voice === "flute"
          ? [osc("sine", f, 0.86, lp, stop), osc("triangle", f, 0.24, lp, stop), osc("sine", f * 2, 0.06, lp, stop)]
          : [osc("sawtooth", f, 0.62, lp, stop, -6), osc("sawtooth", f, 0.62, lp, stop, 6)];
      // the player's lips settle first, then the note starts to waver
      const vib = ac.createOscillator();
      vib.frequency.value = voice === "flute" ? 5.1 : 5.6;
      const depth = ac.createGain();
      depth.gain.setValueAtTime(0, at);
      depth.gain.linearRampToValueAtTime(voice === "flute" ? 9 : 11, at + 0.55);
      vib.connect(depth);
      for (const p of parts) depth.connect(p.o.detune);
      vib.start(at);
      vib.stop(stop);
      shape(voice === "flute" ? 0.055 : 0.02, 0.78, 0.35, Math.max(0.1, len - 0.04), voice === "flute" ? 0.07 : 0.08);
      break;
    }
    case "sub": {
      const stop = at + len + 0.5;
      osc("sine", f, 0.85, amp, stop);
      osc("triangle", f, 0.25, amp, stop);
      shape(0.012, 0.62, 0.35, Math.max(0.05, len - 0.03), 0.045);
      break;
    }
    case "synthbass": {
      const lp = ac.createBiquadFilter();
      lp.type = "lowpass";
      lp.Q.value = 1;
      lp.frequency.setValueAtTime(1100, at);
      lp.frequency.setTargetAtTime(330, at, 0.09);
      lp.connect(amp);
      const stop = at + len + 0.4;
      osc("sawtooth", f, 0.6, lp, stop, -4);
      osc("square", f, 0.3, lp, stop, 4);
      osc("sine", f, 0.35, lp, stop);
      shape(0.005, 0.6, 0.18, Math.max(0.05, len - 0.03), 0.035);
      break;
    }
    default: {
      amp.gain.value = vel;
      shot(kit.get(voice, () => KIT[voice as Drum](RATE)), voice === "dust" ? 0.8 + ((h.at * 97) % 1) * 0.6 : 1);
    }
  }
}
