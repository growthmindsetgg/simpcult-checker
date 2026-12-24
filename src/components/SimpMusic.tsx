"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import s from "./SimpMusic.module.css";

/* simp radio: an original slow love-song loop, played live with Web Audio. No audio file, so
   nothing to license, nothing to download until someone presses play, and no CSP change
   (Web Audio needs no media-src). Off by default: browsers block sound without a tap anyway,
   and nobody wants a casino that shouts on load. The choice is remembered on this device. */

const KEY = "simp-music";
const BPM = 70;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

/* Fmaj7, Em7, Dm7, G7sus -> G7: the oldest "I'd text you first" progression there is */
const CHORDS = [
  [53, 57, 60, 64], // Fmaj7
  [52, 55, 59, 62], // Em7
  [50, 53, 57, 60], // Dm7
  [55, 60, 62, 65], // G7sus4
];
const BASS = [41, 40, 38, 43];

/* music-box melody, two phrases of 4 bars: [beat within the 8-bar loop, note, beats long] */
const MELODY: [number, number, number][] = [
  [0, 76, 1.5], [1.5, 77, 0.5], [2, 76, 1], [3, 72, 1],
  [4, 74, 1.5], [5.5, 72, 0.5], [6, 71, 2],
  [8, 69, 1], [9, 72, 1], [10, 77, 1.5], [11.5, 76, 0.5],
  [12, 74, 3], [15, 67, 1],
  [16, 76, 1.5], [17.5, 77, 0.5], [18, 79, 1], [19, 76, 1],
  [20, 74, 1], [21, 72, 1], [22, 71, 1], [23, 72, 1],
  [24, 77, 1.5], [25.5, 76, 0.5], [26, 74, 1], [27, 72, 1],
  [28, 74, 2], [30, 79, 2],
];
const LOOP_BEATS = 32;

type Engine = { ctx: AudioContext; out: GainNode; stop: () => void };

function voice(ctx: AudioContext, dest: AudioNode, freq: number, t: number, len: number, kind: "keys" | "bell" | "bass", vol: number) {
  const g = ctx.createGain();
  g.connect(dest);
  const o = ctx.createOscillator();
  o.frequency.value = freq;
  if (kind === "bass") {
    o.type = "triangle";
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.03);
    g.gain.setTargetAtTime(vol * 0.5, t + 0.1, 0.4);
    g.gain.setTargetAtTime(0, t + len - 0.1, 0.08);
  } else if (kind === "keys") {
    // soft electric piano: sine with a gentle detuned partner, slow swell and long release
    o.type = "sine";
    const o2 = ctx.createOscillator();
    o2.type = "triangle";
    o2.frequency.value = freq * 1.003;
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    o2.connect(g2).connect(g);
    o2.start(t);
    o2.stop(t + len + 1.5);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.08);
    g.gain.setTargetAtTime(vol * 0.55, t + 0.1, 0.8);
    g.gain.setTargetAtTime(0, t + len, 0.35);
  } else {
    // music box: bright sine with a quiet octave, quick strike, ringing tail
    o.type = "sine";
    const o2 = ctx.createOscillator();
    o2.type = "sine";
    o2.frequency.value = freq * 2;
    const g2 = ctx.createGain();
    g2.gain.value = 0.18;
    o2.connect(g2).connect(g);
    o2.start(t);
    o2.stop(t + len + 2);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.setTargetAtTime(0, t + 0.01, 0.45 + len * 0.15);
  }
  o.start(t);
  o.stop(t + len + 2);
  o.onended = () => g.disconnect();
}

function start(volume: number): Engine {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const out = ctx.createGain();
  out.gain.value = 0;
  out.gain.linearRampToValueAtTime(volume, ctx.currentTime + 1.5);

  // warm it up: a low-pass, and a short feedback echo standing in for a room
  const tone = ctx.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 3200;
  const echo = ctx.createDelay(1);
  echo.delayTime.value = BEAT * 0.75;
  const fb = ctx.createGain();
  fb.gain.value = 0.28;
  const wet = ctx.createGain();
  wet.gain.value = 0.3;
  tone.connect(out);
  tone.connect(echo);
  echo.connect(fb).connect(echo);
  echo.connect(wet).connect(out);
  out.connect(ctx.destination);

  // look-ahead scheduler: queue the next bar a little before it is due
  let next = ctx.currentTime + 0.1;
  let beat = 0;
  const tick = () => {
    while (next < ctx.currentTime + 0.6) {
      const inLoop = beat % LOOP_BEATS;
      if (inLoop % 4 === 0) {
        const bar = (inLoop / 4) % 4;
        CHORDS[bar].forEach((n, i) => voice(ctx, tone, midi(n), next + i * 0.025, BAR - 0.1, "keys", 0.08));
        voice(ctx, tone, midi(BASS[bar] - 12), next, BEAT * 2.5, "bass", 0.22);
        voice(ctx, tone, midi(BASS[bar] - 5), next + BEAT * 2.5, BEAT * 1.4, "bass", 0.14);
      }
      for (const [at, n, len] of MELODY) {
        if (at >= inLoop && at < inLoop + 1) voice(ctx, tone, midi(n), next + (at - inLoop) * BEAT, len * BEAT, "bell", 0.14);
      }
      next += BEAT;
      beat++;
    }
  };
  tick();
  const id = window.setInterval(tick, 150);
  return {
    ctx,
    out,
    stop: () => {
      clearInterval(id);
      out.gain.cancelScheduledValues(ctx.currentTime);
      out.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
      window.setTimeout(() => void ctx.close(), 900);
    },
  };
}

export function SimpMusic() {
  const [on, setOn] = useState(false);
  const engine = useRef<Engine | null>(null);

  // was it on last visit? start at the first tap anywhere (browsers allow sound only after one)
  useEffect(() => {
    if (localStorage.getItem(KEY) !== "on") return;
    const go = () => setOn(true);
    window.addEventListener("pointerdown", go, { once: true });
    window.addEventListener("keydown", go, { once: true });
    return () => {
      window.removeEventListener("pointerdown", go);
      window.removeEventListener("keydown", go);
    };
  }, []);

  useEffect(() => {
    if (!on) return;
    const e = start(0.8);
    engine.current = e;
    // tab hidden: pause the clock, so it neither plays to an empty room nor drains a phone
    const vis = () => void (document.hidden ? e.ctx.suspend() : e.ctx.resume());
    document.addEventListener("visibilitychange", vis);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      e.stop();
      engine.current = null;
    };
  }, [on]);

  // the live games' stage keeps its own sound button bottom left, right where this one sits
  const right = /^\/games\/(live|chog-fight|moncock-fight|molandak-race)(\/|$)/.test(usePathname() ?? "");

  const toggle = () => {
    const next = !on;
    localStorage.setItem(KEY, next ? "on" : "off");
    setOn(next);
  };

  return (
    <button type="button" className={s.btn} data-simp-radio data-on={on} data-side={right ? "right" : undefined} onClick={toggle} aria-pressed={on} aria-label={on ? "Turn off Simp Radio" : "Play Simp Radio"}>
      <span aria-hidden className={s.heart}>♥</span>
      <span className={s.label} aria-hidden>{on ? "Playing" : "Simp Radio"}</span>
      <span aria-hidden className={s.bars}>
        <i /><i /><i />
      </span>
    </button>
  );
}
