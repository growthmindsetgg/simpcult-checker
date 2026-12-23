"use client";

/**
 * The "HD voice" switch beside the commentary's voice button (Commentary.tsx). Renders its children
 * alone, exactly as if it weren't there, unless the HD voice is offered on this device
 * (voice/config.ts's `shipped`, off for now). Nothing is downloaded before the click.
 */
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { HD } from "./config";
import { hdResume, hdServerSnapshot, hdSnapshot, onHdChange, setHd } from "./hd";
import s from "./hdvoice.module.css";

export function HdVoiceSwitch({ children }: { children: ReactNode }) {
  const { state, progress, why } = useSyncExternalStore(onHdChange, hdSnapshot, hdServerSnapshot);
  useEffect(() => {
    void hdResume();
  }, []);
  if (state === "hidden") return children;
  const pct = Math.round(progress * 100);
  const label = { off: `HD voice, ${HD.sizeLabel}`, loading: `HD voice ${pct}%`, on: "HD voice on", failed: "HD voice: try again" }[state];
  const title = {
    off: `A more natural voice, made live on this device. Downloads ${HD.sizeLabel} once and keeps it. Nothing is sent anywhere.`,
    loading: "Getting the HD voice ready. The device's own voice carries on meanwhile. Click to stop.",
    on: "The HD voice is on. Click to go back to the device's own voice.",
    failed: `${why} The device's own voice is used instead.`,
  }[state];
  return (
    <div className={s.controls}>
      {children}
      <button type="button" className={s.hd} data-state={state} aria-pressed={state === "on"} aria-busy={state === "loading"} title={title} onClick={() => setHd(state === "off" || state === "failed")}>
        {state === "loading" && <i className={s.bar} style={{ transform: `scaleX(${progress})` }} aria-hidden />}
        <span>{label}</span>
      </button>
      {state === "failed" && (
        <span className={s.why} role="status">
          {why}
        </span>
      )}
    </div>
  );
}
