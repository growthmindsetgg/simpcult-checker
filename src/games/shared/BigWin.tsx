"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { croupierHere, endCelebration, getCheer, subscribeCheer, type Cheer } from "./bigWinRule";
import { drawShow, heardAt, planShow, playClaps, playShow, showEnds, subBus, type Bus } from "./fireworks";
import s from "./BigWin.module.css";

/**
 * The big win over a table: a few seconds of fireworks across the view, with their sound, and the
 * croupier's clapping where she's on screen (her hands are the controller's; this plays the claps).
 *
 * Mount one per game page. It listens for `celebrate()` (bigWinRule.ts) and draws nothing until then.
 * It can't be clicked or focused, it stops the moment the next round starts (`endCelebration`), the
 * tab hides or the page goes, and with reduced motion it's a still glow instead (the table's own banner says the win).
 *
 * `sound` hands over the game's own audio bus, or null when there's nothing to play into (muted, or
 * no tap yet), so the page keeps a single AudioContext.
 */
export function BigWin({ sound }: { sound: () => Bus | null }) {
  const layer = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [still, setStill] = useState(false);
  const mounted = useSyncExternalStore(noop, yes, no);

  useEffect(() => {
    if (!mounted) return;
    let raf = 0;
    let timer = 0;
    let seen = 0;
    let part: ReturnType<typeof subBus> | null = null;

    const clear = () => {
      const c = canvas.current;
      // an idle page keeps no full-view bitmap around
      if (c) c.width = c.height = 0;
      setStill(false);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      raf = 0;
      layer.current?.removeAttribute("data-on");
      part?.stop();
      part = null;
      timer = window.setTimeout(clear, 300); // once the layer has faded
    };

    const start = (cheer: Cheer) => {
      stop();
      clearTimeout(timer);
      const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const bus = sound();
      const shells = planShow(cheer.id, cheer.returned / cheer.stake);
      if (bus) {
        // the audio clock's time for "the win showed", so a burst is heard as it's seen
        part = subBus(bus);
        const t0 = heardAt(bus.ac, cheer.at);
        if (!calm) playShow(part, shells, t0);
        if (!calm && croupierHere()) playClaps(part, t0);
      }
      if (calm) {
        setStill(true);
        layer.current?.setAttribute("data-on", "");
        timer = window.setTimeout(stop, 4200);
        return;
      }
      setStill(false);
      const c = canvas.current;
      const g = c?.getContext("2d");
      if (!c || !g) return;
      const small = window.innerWidth < 768;
      const dpr = Math.min(window.devicePixelRatio || 1, small ? 1.75 : 1.5);
      layer.current?.setAttribute("data-on", "");
      const ends = showEnds(shells);
      const frame = () => {
        const t = (performance.now() - cheer.at) / 1000;
        if (t > ends) return stop();
        const W = Math.round(window.innerWidth * dpr);
        const H = Math.round(window.innerHeight * dpr);
        if (c.width !== W || c.height !== H) {
          c.width = W;
          c.height = H;
        }
        drawShow(g, shells, t, W, H);
        raf = requestAnimationFrame(frame);
      };
      frame();
      // frames stop in a hidden tab: a timer still ends the show
      timer = window.setTimeout(stop, ends * 1000 + 400);
    };

    const onCheer = () => {
      const cheer = getCheer();
      if (!cheer) {
        if (seen) stop();
        seen = 0;
        return;
      }
      if (cheer.id === seen || cheer.level !== "big") return;
      seen = cheer.id;
      start(cheer);
    };
    const onHide = () => {
      if (document.hidden) stop();
    };
    const off = subscribeCheer(onCheer);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      off();
      document.removeEventListener("visibilitychange", onHide);
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      part?.stop(0.05);
      endCelebration();
    };
  }, [mounted, sound]);

  if (!mounted) return null;
  return createPortal(
    <div ref={layer} className={s.layer} aria-hidden data-bigwin>
      <canvas ref={canvas} className={s.sky} width={0} height={0} />
      {still && <div className={s.still} />}
    </div>,
    document.body,
  );
}

const noop = () => () => {};
const yes = () => true;
const no = () => false;
