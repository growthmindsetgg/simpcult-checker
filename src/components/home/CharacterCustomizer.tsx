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
                <span className={`${s.swatch} ${s.face}`} aria-hidden>
                  <MaskIcon id={m.id} />
                </span>
                {m.label}
              </button>
            ))}
          </div>
          <p className={s.note}>Saved in this browser. Masks of people are fan-made caricatures, not affiliated with Monad. Emo is our own character.</p>
        </div>
      )}
    </div>
  );
}

/** the masks that are a face with a wig: skin, hair and disc colours as on the 3D ones (casino/character/founders) */
const WIGS: Record<"keone" | "james" | "eunice" | "wrichkid", { bg: string; skin: string; hair: string; d: string }> = {
  keone: { bg: "#4a34b8", skin: "#dd9f7b", hair: "#14100f", d: "M5 11.5 3.6 6 6 7 6.4 3.4 9 5.4 10.4 2 12 4.8 13.8 2 15.2 5.4 17.8 3.4 18 7 20.4 6 19 11.5C17.8 9 15 8.4 12 8.4S6.2 9 5 11.5Z" },
  james: { bg: "#23405e", skin: "#e2aa92", hair: "#e9e8ec", d: "M4.8 13C4 6 7 3.2 12 3.2S20 6 19.2 13L17.8 11.6C17.8 8.4 16.4 7.2 14.2 7.2L12 8.6 9.8 7.2C7.6 7.2 6.2 8.4 6.2 11.6Z" },
  eunice: { bg: "#b3307c", skin: "#e4ab88", hair: "#120e12", d: "M4 24C3.4 14 3.4 3.2 12 3.2S20.6 14 20 24H17.6C18.6 16 18.4 10.6 15.4 7 13 9.4 9 10.8 6.2 11.4 5.8 15 6 19 6.4 24Z" },
  wrichkid: { bg: "#14492f", skin: "#efbd9b", hair: "#e9bd5c", d: "M4.8 12.5C3.8 5.6 7.6 3 12.6 3S20.2 5.6 19.2 12.5L18 9.4C15 9 10 9 6.4 9Z" },
};

function MaskIcon({ id }: { id: MaskId }) {
  const box = { viewBox: "0 0 24 24", width: 28, height: 28 };
  const skull = "M5.4 11C5.4 6 8 4 12 4S18.6 6 18.6 11C18.6 17 15.4 21.4 12 21.4S5.4 17 5.4 11Z";
  if (id === "none") {
    return (
      <svg {...box} fill="none" stroke="#a99fbd" strokeWidth="1.6" strokeLinecap="round">
        <circle cx="12" cy="12" r="6.4" />
        <path d="m7.6 16.4 8.8-8.8" />
      </svg>
    );
  }
  if (id === "bill") {
    return (
      <svg {...box}>
        <rect width="24" height="24" fill="#6a2ba0" />
        <circle cx="12" cy="13" r="9" fill="#0b090d" />
        <ellipse cx="8.6" cy="9" rx="3" ry="4.6" fill="#f4f0ee" />
        <ellipse cx="15.4" cy="9" rx="3" ry="4.6" fill="#f4f0ee" />
        <ellipse cx="9.4" cy="10.2" rx="1.2" ry="2.4" fill="#e0182c" />
        <ellipse cx="14.8" cy="10.2" rx="1.2" ry="2.4" fill="#e0182c" />
        <path d="M5.6 15.2Q12 20.6 18.4 15.2" fill="none" stroke="#f4f0ee" strokeWidth="1.5" strokeLinecap="round" />
        <path d="M13.6 17.6h3v3.2q-1.5 1.4-3 0Z" fill="#e0182c" />
      </svg>
    );
  }
  if (id === "emo") {
    return (
      <svg {...box}>
        <rect width="24" height="24" fill="#4b2a63" />
        <path d={skull} fill="#f0e8ec" />
        <path d="M12.4 12.8C13.4 10.8 16.4 10.8 17.6 12.8 16.4 14.6 13.4 14.6 12.4 12.8Z" fill="#0d0a12" />
        <circle cx="15" cy="12.7" r="0.95" fill="#dfe6fb" />
        <path d="M15 14.8c1.2 1.5 1.2 2.6 0 2.6s-1.2-1.1 0-2.6Z" fill="#6f92e4" />
        <path d="M10.4 19q1.8-.9 3.4 0" fill="none" stroke="#571c38" strokeWidth="1.1" strokeLinecap="round" />
        <path d="M3.4 22C2.6 10 4 2.6 12 2.6S21.2 10 20.6 22L18.6 18.6C18.8 13 18 9 15.8 6.4 14 10.4 11.8 12.6 10.8 16.2L9.5 14.4 8.2 17.6 6.8 15.8 5.4 20Z" fill="#0b0910" />
        <path d="M12.8 3.2C9.2 6 7.6 10 7.3 16.4L8.2 17.6 9.4 14.6C9.9 9.8 11.8 6 14.8 3.6Z" fill="#ff2f9c" />
      </svg>
    );
  }
  const f = WIGS[id];
  return (
    <svg {...box}>
      <rect width="24" height="24" fill={f.bg} />
      <path d={skull} fill={f.skin} />
      <path d="M8.8 13h1M14.2 13h1" stroke="#1c100c" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M9.6 17q2.4 1.7 4.8 0" fill="none" stroke="#8e3b3b" strokeWidth="1.1" strokeLinecap="round" />
      <path d={f.d} fill={f.hair} />
      {id === "wrichkid" && <path d="M7 11.2h4v3.4H7zM13 11.2h4v3.4h-4zM11 12.4h2" fill="none" stroke="#15110f" strokeWidth="1" />}
    </svg>
  );
}

function TeeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
      <path d="M8.5 3.5 4 5.6 2.5 10l3 1.3V20h13v-8.7l3-1.3L20 5.6l-4.5-2.1c-.6 1.3-1.9 2.1-3.5 2.1s-2.9-.8-3.5-2.1Z" />
    </svg>
  );
}
