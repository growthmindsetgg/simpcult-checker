"use client";
/**
 * A cabinet card that leans toward the pointer and carries a gloss that follows it. Pointer-only
 * (fine pointers with hover); touch and reduced motion get the plain card. Writes two CSS variables
 * on the element, no React state per move.
 */
import Link from "next/link";
import { useRef, type CSSProperties, type ReactNode } from "react";

export function TiltCard({ href, className, style, children, label }: { href: string; className: string; style?: CSSProperties; children: ReactNode; label: string }) {
  const el = useRef<HTMLAnchorElement>(null);
  const frame = useRef(0);
  const can = () => typeof window !== "undefined" && window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches;

  const onMove = (e: React.PointerEvent<HTMLAnchorElement>) => {
    if (e.pointerType !== "mouse" || !can()) return;
    const n = el.current;
    if (!n) return;
    const r = n.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      n.style.setProperty("--rx", `${((0.5 - y) * 7).toFixed(2)}deg`);
      n.style.setProperty("--ry", `${((x - 0.5) * 9).toFixed(2)}deg`);
      n.style.setProperty("--gx", `${(x * 100).toFixed(1)}%`);
      n.style.setProperty("--gy", `${(y * 100).toFixed(1)}%`);
    });
  };
  const onLeave = () => {
    cancelAnimationFrame(frame.current);
    const n = el.current;
    if (!n) return;
    n.style.setProperty("--rx", "0deg");
    n.style.setProperty("--ry", "0deg");
  };

  return (
    <Link ref={el} href={href} className={className} style={style} onPointerMove={onMove} onPointerLeave={onLeave} aria-label={label}>
      {children}
    </Link>
  );
}
