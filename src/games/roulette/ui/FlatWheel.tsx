"use client";

import { memo, useEffect, useImperativeHandle, useMemo, useRef, type Ref } from "react";
import { POCKETS, WHEEL_ORDER, colorOf, wheelIndexOf } from "../config";
import { MONAD_GLYPH_BOX, MONAD_GLYPH_PATH } from "@/lib/brand/marks";
import type { WheelDriver } from "./wheelBridge";
import styles from "./roulette.module.css";

/**
 * The wheel as one inline SVG: the first paint under the 3D stage (tilted in CSS to sit where the
 * 3D wheel will), and the whole wheel on devices without WebGL, where it spins with WAAPI.
 */
const SEG = 360 / POCKETS;
const FILL = { red: "#9e1b2f", black: "#17111b", green: "#0f6b45" } as const;

/** the mon animals on the turning cone, between the spokes (the slot's symbol art, shared with the 3D wheel) */
const MONS = ["chog", "molandak", "moyaki"] as const;
const GLYPH = MONAD_GLYPH_BOX.join(" ");

/** rounded: the server's and the browser's Math.cos differ in the last digits, which breaks hydration */
const round = (v: number) => Math.round(v * 1000) / 1000;
function polar(r: number, deg: number): [number, number] {
  const a = ((deg - 90) * Math.PI) / 180;
  return [round(r * Math.cos(a)), round(r * Math.sin(a))];
}

function arc(r0: number, r1: number, a0: number, a1: number) {
  const [x0, y0] = polar(r1, a0);
  const [x1, y1] = polar(r1, a1);
  const [x2, y2] = polar(r0, a1);
  const [x3, y3] = polar(r0, a0);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r1} ${r1} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}A${r0} ${r0} 0 0 0 ${x3.toFixed(2)} ${y3.toFixed(2)}Z`;
}

export const FlatWheel = memo(function FlatWheel({ driverRef, tilted, live }: { driverRef?: Ref<WheelDriver | null>; tilted: boolean; live: boolean }) {
  const rotor = useRef<SVGGElement>(null);
  const ballOrbit = useRef<SVGGElement>(null);
  const ball = useRef<SVGCircleElement>(null);
  const angle = useRef(0); // rotor rotation, degrees clockwise
  const hiRef = useRef<SVGPathElement>(null);

  const segments = useMemo(
    () =>
      WHEEL_ORDER.map((n, k) => {
        const a0 = k * SEG - SEG / 2;
        const a1 = a0 + SEG;
        const [tx, ty] = polar(80, k * SEG);
        return { n, k, ring: arc(72, 88, a0, a1), pocket: arc(56, 71, a0, a1), fill: FILL[colorOf(n)], tx, ty, rot: round(k * SEG) };
      }),
    [],
  );

  const restAt = (pocket: number | null) => {
    if (!rotor.current || !ballOrbit.current || !ball.current) return;
    rotor.current.style.transform = `rotate(${angle.current}deg)`;
    if (pocket === null) {
      ball.current.style.opacity = "0";
      return;
    }
    ball.current.style.opacity = "1";
    ballOrbit.current.style.transform = `rotate(${angle.current + wheelIndexOf(pocket) * SEG}deg)`;
  };

  useImperativeHandle(
    driverRef,
    (): WheelDriver => ({
      push() {},
      rest: restAt,
      focus() {},
      highlight(pocket) {
        const el = hiRef.current;
        if (!el) return;
        if (pocket === null) {
          el.style.opacity = "0";
          return;
        }
        const k = wheelIndexOf(pocket);
        el.setAttribute("d", arc(56, 88, k * SEG - SEG / 2, k * SEG + SEG / 2));
        el.style.opacity = "1";
      },
      async land(pocket, { short }) {
        const r = rotor.current;
        const o = ballOrbit.current;
        const b = ball.current;
        if (!r || !o || !b || !r.animate) return restAt(pocket);
        const dur = short ? 900 : 4200;
        const from = angle.current;
        const to = from + (short ? 180 : 540) + Math.random() * 120;
        angle.current = to % 360;
        // the ball ends at the pocket's place on the rotor; it runs the other way first
        const ballEnd = to + wheelIndexOf(pocket) * SEG;
        const ballStart = ballEnd + (short ? 540 : 1800);
        b.style.opacity = "1";
        const easing = "cubic-bezier(0.15, 0.6, 0.25, 1)";
        const a1 = r.animate([{ transform: `rotate(${from}deg)` }, { transform: `rotate(${to}deg)` }], { duration: dur, easing, fill: "forwards" });
        const a2 = o.animate([{ transform: `rotate(${ballStart}deg)` }, { transform: `rotate(${ballEnd}deg)` }], {
          duration: dur,
          easing: "cubic-bezier(0.2, 0.7, 0.3, 1)",
          fill: "forwards",
        });
        // out on the track, then down into the pocket (a transform: geometry attributes don't animate everywhere)
        const drop = b.animate(
          [{ transform: "translateY(-27.5px)" }, { transform: "translateY(-27.5px)", offset: 0.55 }, { transform: "translateY(0px)" }],
          { duration: dur, easing: "ease-in", fill: "forwards" },
        );
        await Promise.race([Promise.all([a1.finished, a2.finished, drop.finished]), new Promise((r) => setTimeout(r, dur + 400))]).catch(() => {});
        restAt(pocket);
        a1.cancel();
        a2.cancel();
        drop.cancel();
      },
    }),
    [],
  );

  // the poster waits with the ball off the wheel; the live flat wheel is told where it rests
  useEffect(() => {
    if (!live) restAt(null);
  }, [live]);

  return (
    <div className={styles.flat} data-tilted={tilted || undefined} aria-hidden>
      <svg viewBox="-112 -112 224 224" className={styles.flatSvg}>
        <defs>
          <radialGradient id="rl-wood" cx="50%" cy="45%" r="60%">
            <stop offset="0.72" stopColor="#3b2091" />
            <stop offset="0.86" stopColor="#28125f" />
            <stop offset="1" stopColor="#140733" />
          </radialGradient>
          <radialGradient id="rl-cone" cx="45%" cy="40%" r="60%">
            <stop offset="0" stopColor="#4a30c0" />
            <stop offset="1" stopColor="#1f0d63" />
          </radialGradient>
          <radialGradient id="rl-disc">
            <stop offset="0" stopColor="#ddd4ff" />
            <stop offset="0.55" stopColor="#b5a4ff" />
            <stop offset="1" stopColor="#7e68f2" />
          </radialGradient>
          <linearGradient id="rl-brass" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f6dc95" />
            <stop offset="0.5" stopColor="#d9a845" />
            <stop offset="1" stopColor="#7a5418" />
          </linearGradient>
        </defs>
        <circle r="110" fill="url(#rl-wood)" />
        <circle r="104" fill="none" stroke="url(#rl-brass)" strokeWidth="1.4" />
        <circle r="96" fill="#1a0a45" />
        <circle r="91" fill="none" stroke="#4a34a6" strokeWidth="6" />
        {Array.from({ length: 8 }, (_, i) => {
          const [x, y] = polar(93, i * 45 + 22.5);
          return <rect key={i} x={x - 1.6} y={y - 3} width="3.2" height="6" fill="url(#rl-brass)" transform={`rotate(${i * 45 + 22.5} ${x} ${y})`} />;
        })}
        <g ref={rotor} className={styles.flatRotor}>
          {segments.map((s) => (
            <g key={s.n}>
              <path d={s.ring} fill={s.fill} />
              <path d={s.pocket} fill={s.fill} opacity="0.72" />
              <text
                x={s.tx}
                y={s.ty}
                transform={`rotate(${s.rot} ${s.tx} ${s.ty})`}
                className={styles.flatNum}
                textAnchor="middle"
                dominantBaseline="central"
              >
                {s.n}
              </text>
            </g>
          ))}
          {segments.map((s) => {
            const [x0, y0] = polar(56, s.rot + SEG / 2);
            const [x1, y1] = polar(88, s.rot + SEG / 2);
            return <line key={`f${s.n}`} x1={x0} y1={y0} x2={x1} y2={y1} stroke="#d9a845" strokeWidth="0.7" />;
          })}
          <circle r="88" fill="none" stroke="url(#rl-brass)" strokeWidth="1.2" />
          <circle r="71.5" fill="none" stroke="url(#rl-brass)" strokeWidth="0.8" />
          <circle r="56" fill="url(#rl-cone)" stroke="url(#rl-brass)" strokeWidth="1" />
          {[...MONS, null].map((mon, i) => (
            <g key={mon ?? "monad"} transform={`rotate(${i * 90 - 135}) translate(0 38)`}>
              <circle r="13.5" fill={mon ? "url(#rl-disc)" : "#6e54ff"} stroke="url(#rl-brass)" strokeWidth="1" />
              {mon ? (
                <image href={`/games/slot/symbols/mascot-${mon}.webp`} x="-11" y="-11" width="22" height="22" />
              ) : (
                <svg x="-7" y="-7" width="14" height="14" viewBox={GLYPH}>
                  <path d={MONAD_GLYPH_PATH} fill="#fff" fillRule="evenodd" />
                </svg>
              )}
            </g>
          ))}
          {[0, 90, 180, 270].map((a) => {
            const [x, y] = polar(30, a);
            return (
              <g key={a}>
                <line x1="0" y1="0" x2={x} y2={y} stroke="#d9a845" strokeWidth="3" strokeLinecap="round" />
                <circle cx={x} cy={y} r="3.6" fill="url(#rl-brass)" />
              </g>
            );
          })}
          <circle r="11.5" fill="url(#rl-brass)" />
          <circle r="9.4" fill="#6e54ff" />
          <svg x="-5.5" y="-5.5" width="11" height="11" viewBox={GLYPH}>
            <path d={MONAD_GLYPH_PATH} fill="#fff" fillRule="evenodd" />
          </svg>
          <path ref={hiRef} className={styles.flatHi} d="" />
        </g>
        <g ref={ballOrbit}>
          <circle ref={ball} cx="0" cy="-63.5" r="3.4" fill="#fbf6ec" stroke="#cfc4b4" strokeWidth="0.5" style={{ opacity: 0 }} />
        </g>
      </svg>
    </div>
  );
});
