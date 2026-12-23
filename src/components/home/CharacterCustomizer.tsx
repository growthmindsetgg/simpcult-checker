"use client";
/**
 * "Dress Keone": the home hero's small control for the character at the machine. Pick a jersey and a
 * face mask; the choice is saved in this browser (localStorage, see casino/character/look.ts) and
 * applied live to Keone in the 3D room, here and on the slot page.
 *
 * Only shown while a live 3D stage is mounted (the casino registers its controls): on the low tier
 * or with 3D switched off the hero is the poster, and there is no one to dress. The poster itself
 * always shows the default look.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { casino } from "@/casino/contract";
import { MASKS, TEES, keoneLook, type MaskId, type TeeId } from "@/casino/character/look";
import s from "./CharacterCustomizer.module.css";

const stageLive = () => casino.controls !== null;

/** a swatch per jersey, matching the 3D cloth (casino/character/jerseys.ts) */
const TEE_SWATCH: Record<TeeId, { bg: string; ink: string }> = {
  plain: { bg: "#18181c", ink: "#8b8b96" },
  simp: { bg: "#17141c", ink: "#ff4fa3" },
  monad: { bg: "#2f1a86", ink: "#b9a8ff" },
  r3tard: { bg: "#dcd7cb", ink: "#c3202f" },
  skrumpeys: { bg: "#e97f1c", ink: "#40200c" },
  chog: { bg: "#7a62ff", ink: "#241250" },
  molandak: { bg: "#17796d", ink: "#eebc4e" },
};

export function CharacterCustomizer() {
  const live = useSyncExternalStore(casino.subscribe, stageLive, () => false);
  const look = useSyncExternalStore(keoneLook.subscribe, keoneLook.get, keoneLook.server);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  // Escape and a tap outside close the panel
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (wrap.current && e.target instanceof Node && !wrap.current.contains(e.target)) setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  if (!live) return null;

  const pickTee = (tee: TeeId) => keoneLook.set({ tee });
  const pickMask = (mask: MaskId) => keoneLook.set({ mask });

  return (
    <div className={s.root} ref={wrap}>
      <button
        ref={button}
        type="button"
        className={s.trigger}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={s.tee} style={{ background: TEE_SWATCH[look.tee].bg, color: TEE_SWATCH[look.tee].ink }} aria-hidden>
          <TeeIcon />
        </span>
        Dress Keone
      </button>
      {open && (
        <div className={s.panel} id={panelId} role="group" aria-label="Dress Keone">
          <p className={s.title}>Jersey</p>
          <div className={s.options} role="radiogroup" aria-label="Jersey">
            {TEES.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={look.tee === t.id}
                className={s.option}
                onClick={() => pickTee(t.id)}
              >
                <span className={s.swatch} style={{ background: TEE_SWATCH[t.id].bg, color: TEE_SWATCH[t.id].ink }} aria-hidden>
                  <TeeIcon />
                </span>
                {t.label}
              </button>
            ))}
          </div>
          <p className={s.title}>Mask</p>
          <div className={s.options} role="radiogroup" aria-label="Mask">
            {MASKS.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={look.mask === m.id}
                className={s.option}
                onClick={() => pickMask(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className={s.note}>Saved in this browser. Masks are fan-made caricatures, not affiliated with Monad.</p>
        </div>
      )}
    </div>
  );
}

function TeeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
      <path d="M8.5 3.5 4 5.6 2.5 10l3 1.3V20h13v-8.7l3-1.3L20 5.6l-4.5-2.1c-.6 1.3-1.9 2.1-3.5 2.1s-2.9-.8-3.5-2.1Z" />
    </svg>
  );
}
