"use client";
import { useState } from "react";
import { pictureSrc } from "./data";
import s from "./tour.module.css";

/** the letters on a stand-in: "@jani_shanu" → "JS", "The 10k Squad" → "T1" */
export const initials = (name: string) =>
  name
    .replace(/^@/, "")
    .split(/[\s_]+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

/** somebody else's picture, over a stand-in drawn by us that stays when it can't load */
export function Pic({ img, name, shape = "square", className = "" }: { img?: string; name: string; shape?: "square" | "round" | "card"; className?: string }) {
  const [gone, setGone] = useState(false);
  return (
    <span className={`${s.pic} ${className}`} data-shape={shape} aria-hidden>
      <span className={s.picLetters}>{shape === "card" ? name.replace(/^.*#/, "#") : initials(name)}</span>
      {img && !gone && (
        // eslint-disable-next-line @next/next/no-img-element -- already sized and cached by our own route
        <img src={pictureSrc(img)} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setGone(true)} />
      )}
    </span>
  );
}
