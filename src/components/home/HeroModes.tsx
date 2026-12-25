"use client";
/**
 * How the first screen is shown: 2D (the still picture, no WebGL at all), 3D OG (Keone's own scene,
 * the one the page opens with) or Simp (the whole casino behind it, visit.ts). Only 2D and 3D OG
 * are remembered (casino/quality.ts, the same switch the slot page has); Simp is for this visit.
 *
 * Three radio buttons. What the device can show is only known in the browser, so until then they
 * hold their place, invisible, from the server's HTML on; without WebGL there is nothing to pick.
 */
import { useId, useRef } from "react";
import { canRun3D, set3D, useReducedMotion, useTier } from "@/casino/quality";
import { useMounted } from "@/lib/useMounted";
import s from "./visit.module.css";
import { loadRoom, room, tooWeak, useRoom } from "./visit";

const MODES = [
  { id: "2d", name: "2D", hint: "A still picture, lightest on the battery" },
  { id: "og", name: "3D OG", hint: "Keone at his machine" },
  { id: "simp", name: "Simp", hint: "Look around the whole casino. You can also drag the picture" },
] as const;
type Mode = (typeof MODES)[number]["id"];

/** the floor, seen from the corner by the window: the first thing Simp shows */
const FIRST = -1;

export function HeroModes() {
  const mounted = useMounted();
  const tier = useTier();
  const reduced = useReducedMotion();
  const open = useRoom((r) => r.phase === "coming" || r.phase === "making" || r.phase === "live");
  const lost = useRoom((r) => r.lost);
  const legend = useId();
  const byHand = useRef(false);
  const known = mounted && tier !== null;
  if (known && (!canRun3D() || tier.reason === "forced")) return null;
  const mode: Mode = open ? "simp" : known && tier.quality === "low" ? "2d" : "og";
  const modes = known && (lost || tooWeak(tier)) ? MODES.slice(0, 2) : MODES;

  const pick = (to: Mode, radio: HTMLInputElement) => {
    // what was picked shows at the top of the page: go and see it
    if (window.scrollY > 0) window.scrollTo({ top: 0, behavior: reduced ? "instant" : "smooth" });
    if (to === "simp") {
      loadRoom().catch(() => {});
      room.enter(FIRST);
      // clicked: from here the arrow keys go round the casino, not on to the next of these three
      if (byHand.current) requestAnimationFrame(() => radio.blur());
      return;
    }
    room.leave();
    if (to === "2d" || tier?.quality === "low") set3D(to === "og");
  };

  return (
    <fieldset
      className={s.modes}
      aria-labelledby={legend}
      data-known={known}
      disabled={!known}
      onPointerDown={() => void (byHand.current = true)}
      onKeyDown={() => void (byHand.current = false)}
    >
      <legend id={legend} className="sr-only">
        How to show the casino
      </legend>
      {modes.map((m) => (
        <label key={m.id} title={m.hint}>
          <input type="radio" name="hero-mode" value={m.id} checked={known && mode === m.id} onChange={(e) => pick(m.id, e.currentTarget)} />
          <span>{m.name}</span>
        </label>
      ))}
    </fieldset>
  );
}
