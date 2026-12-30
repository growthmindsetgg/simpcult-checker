/**
 * The Derby's television graphics along the top of the stage: a lap card as each of the three laps
 * begins, and the winner's moment once the result is official. Plain DOM, laid over the canvas by
 * the HUD (Hud.tsx).
 *
 * Everything is a function of the show clock: when a lap begins comes from the script, and each
 * frame's look from how long ago that was (no CSS animations, no timers, nothing added up frame by
 * frame). Someone who joins late, comes back to a hidden tab or drops frames sees the card exactly
 * as it is at that moment, or no card once it has gone.
 */
import type { RaceScript } from "../../../engine";
import { LAP, LAPS, clamp01, distancesAt, easeOutBack, planOf } from "./layout";

/* ── when ──────────────────────────────────────────────────────────────────────────────── */

export const LAP_CARD_MS = 2400;
/** the winner's banner stays this long, then the usual HUD comes back */
export const WINNER_MS = 6000;
const IN_MS = 340;
const OUT_MS = 260;

const starts = new WeakMap<RaceScript, number[]>();
const dist: number[] = [];

/** the show ms each lap begins: lap 1 as the gates open, then as the leader crosses the line */
export function lapStarts(s: RaceScript): number[] {
  let out = starts.get(s);
  if (out) return out;
  const plan = planOf(s);
  out = [plan.runStart];
  for (let lap = 1; lap < LAPS; lap++) {
    let lo = out[lap - 1];
    let hi = plan.total;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      distancesAt(s, mid, dist);
      let lead = -Infinity;
      for (let i = 0; i < s.splits.length; i++) lead = Math.max(lead, dist[i]);
      if (lead >= lap * LAP) hi = mid;
      else lo = mid;
    }
    out.push(hi);
  }
  starts.set(s, out);
  return out;
}

/** the lap card up at `ms`, if one is: which lap (1..3) and for how long it has been up */
export function lapCardAt(s: RaceScript, ms: number): { lap: number; age: number } | null {
  const at = lapStarts(s);
  for (let k = at.length - 1; k >= 0; k--) {
    if (ms < at[k]) continue;
    const age = ms - at[k];
    return age < LAP_CARD_MS ? { lap: k + 1, age } : null;
  }
  return null;
}

/** how far in a graphic is, `age` ms into its `life`: 0 away, 1 in place */
export function presence(age: number, life: number): number {
  if (age < 0 || age >= life) return 0;
  return Math.min(clamp01(age / IN_MS), clamp01((life - age) / OUT_MS));
}

/* ── the graphics ──────────────────────────────────────────────────────────────────────── */

const FONT = "var(--display)";
const MONO = `var(--f-mono, ui-monospace, Menlo, monospace)`;
const BITS = 26;
const BIT_COLORS = ["#ffd36e", "#ff5fb8", "#b48fe6", "#ffffff", "#7ee0ff"];

const css = (el: HTMLElement, s: Partial<CSSStyleDeclaration>) => Object.assign(el.style, s);
const el = (parent: HTMLElement, s: Partial<CSSStyleDeclaration> = {}, tag: "div" | "span" = "div") => {
  const d = document.createElement(tag);
  css(d, s);
  parent.appendChild(d);
  return d;
};
const text = (node: HTMLElement, t: string) => {
  if (node.textContent !== t) node.textContent = t;
};

export type Broadcast = ReturnType<typeof buildBroadcast>;

export function buildBroadcast(root: HTMLElement) {
  /* the lap card */
  const lap = el(root, { position: "absolute", display: "none", alignItems: "center", justifyContent: "center", gap: "12px", overflow: "hidden", boxSizing: "border-box", borderRadius: "12px", background: "linear-gradient(180deg, rgba(58, 22, 92, 0.96), rgba(22, 8, 38, 0.94))", border: "2px solid #e9bf5a", boxShadow: "0 8px 24px rgba(0,0,0,0.4)", fontFamily: FONT, zIndex: "3" });
  lap.dataset.molandakLap = "0";
  const word = el(lap, { fontFamily: MONO, fontWeight: "700", letterSpacing: "0.34em", color: "#fbf6ec", fontSize: "13px" }, "span");
  word.textContent = "LAP";
  const num = el(lap, { fontWeight: "700", color: "#ffd36e", lineHeight: "1", textShadow: "0 0 18px rgba(255, 190, 90, 0.75)", display: "inline-block" }, "span");
  const side = el(lap, { display: "flex", flexDirection: "column", gap: "5px", alignItems: "flex-start" });
  const sub = el(side, { fontWeight: "700", letterSpacing: "0.14em", textTransform: "uppercase", whiteSpace: "nowrap", lineHeight: "1" }, "span");
  const pips = el(side, { display: "flex", gap: "4px" });
  const pip = Array.from({ length: LAPS }, () => el(pips, { width: "22px", height: "5px", borderRadius: "3px" }, "span"));
  const shine = el(lap, { position: "absolute", top: "0", bottom: "0", width: "22%", background: "linear-gradient(100deg, transparent, rgba(255, 236, 180, 0.45), transparent)" });

  /* the winner: a gold edge round the picture, confetti along the top, and the banner */
  const glow = el(root, { position: "absolute", inset: "0", display: "none", borderRadius: "inherit", boxShadow: "inset 0 0 0 3px rgba(255, 211, 110, 0.95), inset 0 0 34px 4px rgba(255, 180, 70, 0.55)" });
  const rain = el(root, { position: "absolute", left: "0", right: "0", top: "0", height: "44%", overflow: "hidden", display: "none", zIndex: "4" });
  const bits = Array.from({ length: BITS }, (_, i) => el(rain, { position: "absolute", left: `${((i * 61.8) % 100).toFixed(1)}%`, top: "0", width: i % 3 ? "5px" : "7px", height: i % 3 ? "9px" : "7px", borderRadius: i % 4 ? "1px" : "50%", background: BIT_COLORS[i % BIT_COLORS.length] }));
  const win = el(root, { position: "absolute", display: "none", boxSizing: "border-box", overflow: "hidden", borderRadius: "14px", border: "2px solid #fff1c8", background: "linear-gradient(180deg, #ffd873, #f0a52a)", color: "#2a0f3a", boxShadow: "0 0 34px rgba(255, 190, 70, 0.7), 0 10px 26px rgba(0,0,0,0.45)", textAlign: "center", fontFamily: FONT, zIndex: "3" });
  win.dataset.molandakWinner = "0";
  const rays = el(win, { position: "absolute", left: "50%", top: "50%", width: "900px", height: "900px", margin: "-450px 0 0 -450px", background: "repeating-conic-gradient(rgba(255, 255, 255, 0.34) 0deg 7deg, transparent 7deg 20deg)" });
  const body = el(win, { position: "relative" });
  const kicker = el(body, { fontFamily: MONO, fontWeight: "900", letterSpacing: "0.42em", textIndent: "0.42em", lineHeight: "1" });
  kicker.textContent = "WINNER";
  const line = el(body, { display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", marginTop: "4px" });
  const chip = el(line, { display: "inline-grid", placeItems: "center", borderRadius: "50%", fontFamily: MONO, fontWeight: "800", boxSizing: "border-box", flex: "none" }, "span");
  const name = el(line, { fontWeight: "700", lineHeight: "1.05", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, "span");
  const by = el(body, { fontWeight: "700", letterSpacing: "0.06em", lineHeight: "1", marginTop: "3px" });

  return { lap, word, num, sub, pip, shine, glow, rain, bits, win, rays, kicker, line, chip, name, by };
}

/** room kept on the right for the stage's full-screen key (Hud.tsx KEY_ROOM) */
export function placeBroadcast(b: Broadcast, compact: boolean, keyRoom: number) {
  css(b.lap, compact ? { left: "8px", width: `calc(100% - ${keyRoom + 8}px)`, top: "8px", height: "50px" } : { left: "calc(50% - 160px)", width: "320px", top: "10px", height: "66px" });
  css(b.num, { fontSize: compact ? "40px" : "54px" });
  css(b.sub, { fontSize: compact ? "13px" : "17px" });
  css(b.win, compact ? { left: "8px", width: `calc(100% - ${keyRoom + 8}px)`, top: "8px", padding: "6px 10px 7px" } : { left: "calc(50% - 200px)", width: "400px", top: "10px", padding: "10px 16px 11px" });
  css(b.kicker, { fontSize: compact ? "10px" : "13px" });
  css(b.chip, { width: compact ? "24px" : "34px", height: compact ? "24px" : "34px", fontSize: compact ? "13px" : "18px" });
  css(b.by, { fontSize: compact ? "10.5px" : "13px" });
  b.name.dataset.size = compact ? "22" : "34";
  b.name.style.fontSize = `${b.name.dataset.size}px`;
}

export function paintLapCard(b: Broadcast, card: { lap: number; age: number } | null, reduced: boolean): number {
  const p = card ? presence(card.age, LAP_CARD_MS) : 0;
  const on = card ? String(card.lap) : "0";
  if (b.lap.dataset.molandakLap !== on) {
    b.lap.dataset.molandakLap = on;
    b.lap.style.display = card ? "flex" : "none";
    if (card) {
      const final = card.lap === LAPS;
      text(b.num, String(card.lap));
      text(b.sub, final ? "Final lap" : card.lap === 1 ? "They're off" : `of ${LAPS}`);
      css(b.sub, { color: final ? "#ff8ec0" : "#fbf6ec" });
      css(b.lap, { borderColor: final ? "#ff5fa0" : "#e9bf5a" });
      b.pip.forEach((d, i) => css(d, { background: i < card.lap ? (final ? "#ff5fa0" : "#ffd36e") : "rgba(255,255,255,0.22)" }));
    }
  }
  if (!card) return 0;
  // drops in with a little overshoot, lifts away; the number lands a beat after the plate
  const drop = reduced ? 0 : card.age < LAP_CARD_MS / 2 ? 1 - easeOutBack(clamp01(card.age / IN_MS)) : 1 - p;
  b.lap.style.opacity = p.toFixed(3);
  b.lap.style.transform = `translateY(${(-70 * drop).toFixed(1)}px)`;
  b.num.style.transform = reduced ? "" : `scale(${(1 + 0.6 * (1 - clamp01((card.age - 120) / 300))).toFixed(3)})`;
  const sweep = clamp01((card.age - 300) / 700);
  b.shine.style.left = reduced || sweep <= 0 || sweep >= 1 ? "-30%" : `${(-25 + 130 * sweep).toFixed(1)}%`;
  return p;
}

export type Winner = { lane: number; name: string; accent: string; body: string; ink: string; margin: string; mine: boolean };

/** `age`: ms since the result became official (< 0 before: nothing is drawn, and nothing says who) */
export function paintWinner(b: Broadcast, w: Winner | null, age: number, reduced: boolean): number {
  const p = w ? presence(age, WINNER_MS) : 0;
  const on = w && p > 0 ? `${w.lane + 1}|${w.name}|${w.margin}|${w.mine}` : "0";
  if (b.win.dataset.molandakWinner !== on) {
    b.win.dataset.molandakWinner = on;
    const show = on === "0" ? "none" : "block";
    b.win.style.display = show;
    b.glow.style.display = show;
    b.rain.style.display = on === "0" || reduced ? "none" : "block";
    if (w && on !== "0") {
      text(b.chip, String(w.lane + 1));
      css(b.chip, { background: w.accent, color: w.ink, border: `2px solid ${w.body}` });
      text(b.name, w.name);
      b.name.style.fontSize = `${Number(b.name.dataset.size) * (w.name.length > 12 ? 0.78 : 1)}px`;
      text(b.by, `by ${w.margin}${w.mine ? " · your pick!" : ""}`);
    } else {
      // nothing of the last race's winner is left in the page
      text(b.chip, "");
      text(b.name, "");
      text(b.by, "");
    }
  }
  if (!w || p <= 0) return 0;
  const k = reduced ? 1 : easeOutBack(clamp01(age / 460), 2.4);
  b.win.style.opacity = p.toFixed(3);
  b.win.style.transform = reduced ? "" : `translateY(${(-18 * (1 - k)).toFixed(1)}px) scale(${(0.6 + 0.4 * k).toFixed(3)})`;
  b.rays.style.transform = `rotate(${reduced ? 0 : ((age * 0.018) % 360).toFixed(2)}deg)`;
  // the edge flares as the result lands, then settles
  b.glow.style.opacity = (p * (reduced ? 0.6 : 0.55 + 0.45 * Math.max(0, 1 - age / 900) + 0.12 * Math.sin(age / 180))).toFixed(3);
  if (!reduced) {
    const h = b.rain.clientHeight;
    b.bits.forEach((d, i) => {
      const t = age / 1000 - (i % 9) * 0.09;
      const fall = t < 0 ? -1 : (t * (0.42 + (i % 5) * 0.07) + ((i * 0.37) % 0.25)) % 1.15;
      d.style.opacity = fall < 0 ? "0" : (p * clamp01((1 - fall) * 2.5)).toFixed(2);
      d.style.transform = `translate(${(Math.sin(t * 3 + i) * 9).toFixed(1)}px, ${(fall * h - 8).toFixed(1)}px) rotate(${((t * 260 + i * 47) % 360).toFixed(0)}deg)`;
    });
  }
  return p;
}
