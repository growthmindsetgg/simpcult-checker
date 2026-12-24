/**
 * Chog Fight's pay-per-view graphics, on top of the shared fight overlay (which keeps the clock
 * bug, the bell, the knockdown count, the K.O. plate and the replay tag; Chog switches off its
 * round card and winner card and draws these instead):
 *
 *  - the walk-outs: a lower third for each fighter as it comes out (name, corner, odds) and the
 *    tale of the tape for the face-off (both names, corners, odds, win chance);
 *  - the rounds: a fight-card "ROUND 2" / "FINAL ROUND" plate in the corners' colours;
 *  - the result: "WINNER · by KO · R3 1:47".
 *
 * Chog Fight v3 (script v5) adds: the break's countdown to the bell (until the next round's card),
 * a decision's "TO THE JUDGES" and the three cards read one at a time (each score with its corner, "28 RED – 29 BLUE",
 * the higher one in its corner's colour), "SPLIT / UNANIMOUS DECISION" for the suspense, the pin
 * replay's tag, and the method on the winner card ("BY PIN · R2 1:12", "RED BY SPLIT DECISION ·
 * 29-28 28-29 30-27": timeline.methodOf). The winner card only ever comes from the official end (v3.shown).
 *
 * Only what the lineup and the script say is shown: no invented records. Pure in the show clock
 * (the PreFrame / FightFrame); each plate redraws only when its text changes.
 */
import { Group, type PerspectiveCamera } from "three";
import { FIGHT, FIGHT_V3, cardLabel, methodOf, type FightFrame, type FightPlan } from "../../timeline";
import { billing } from "./billing";
import { Plate, brassText, plainText } from "../fight/overlay";
import { CORNER } from "../looks";
import { AWARD } from "./ringside";
import { V3_ROUND_LINE, breakCountdown, shown } from "./v3";
import type { PreFrame } from "./entrance";

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const outBack = (t: number) => {
  const u = clamp01(t) - 1;
  return 1 + 2.4 * u * u * u + 1.4 * u * u;
};
const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export type CardInfo = {
  names: [string, string];
  colors: [string, string];
  /** what a 1-point pick pays (null: not known) */
  odds: [number | null, number | null];
  /** each one's chance to win, 0..1, from the lineup's weights (null: not known) */
  chance: [number | null, number | null];
  winner: number;
};

const odds = (m: number | null) => (m && Number.isFinite(m) ? `×${m.toFixed(2)}` : "–");

/** a dark plate with a corner-coloured edge (or both corners' colours, split) */
function plate(c: CanvasRenderingContext2D, w: number, h: number, left: string, right: string) {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "rgba(16, 8, 20, 0.94)");
  g.addColorStop(1, "rgba(6, 3, 9, 0.94)");
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(w * 0.03, 0);
  c.lineTo(w, 0);
  c.lineTo(w * 0.97, h);
  c.lineTo(0, h);
  c.closePath();
  c.fill();
  const band = c.createLinearGradient(0, 0, w, 0);
  band.addColorStop(0, left);
  band.addColorStop(0.5, left === right ? left : "#2a1030");
  band.addColorStop(1, right);
  c.fillStyle = band;
  c.fillRect(w * 0.03, 0, w * 0.97, h * 0.045);
  c.fillRect(0, h * 0.955, w * 0.97, h * 0.045);
}

/** the winner card's words: the method line is as big as its length allows (a decision's names three cards) */
function winnerCard(c: CanvasRenderingContext2D, w: number, h: number, side: number, name: string, how: string) {
  plainText(c, "WINNER", w / 2, h * 0.18, h * 0.13, side === 0 ? "#ff8a95" : "#8db4ff", 900, 0);
  brassText(c, name, w / 2, h * 0.47, Math.min(h * 0.32, (w * 1.45) / Math.max(5, name.length)));
  plainText(c, how, w / 2, h * 0.8, Math.min(h * 0.17, (w * 1.95) / Math.max(10, how.length)), "#fff1d6", 900, 0.1);
}

export class ChogBroadcast {
  group = new Group();
  private third = new Plate(1024, 200, 8);
  private tape = new Plate(1024, 620, 9);
  private round = new Plate(1024, 300, 10);
  private winner = new Plate(1024, 360, 11);
  /** v3: the break's countdown, the judges' cards, the pin replay's tag */
  private count = new Plate(512, 256, 10);
  private judges = new Plate(1024, 440, 10);
  private tag = new Plate(512, 128, 12);
  private all = [this.third, this.tape, this.round, this.winner, this.count, this.judges, this.tag];

  constructor() {
    for (const p of this.all) this.group.add(p.mesh);
  }

  update(camera: PerspectiveCamera, pre: PreFrame | null, f: FightFrame | null, plan: FightPlan | null, info: CardInfo, reduced: boolean) {
    this.group.position.copy(camera.position);
    this.group.quaternion.copy(camera.quaternion);
    const H = Math.tan((camera.fov * Math.PI) / 360);
    const aspect = camera.aspect || 1.6;
    const fit = (want: number) => Math.min(want, 1.9 * aspect);
    for (const p of this.all) p.mesh.visible = false;

    /* the walk-outs */
    if (pre && !f) {
      const t = pre.third;
      if (t.who >= 0 && t.a > 0.01) {
        const s = t.who as 0 | 1;
        const name = info.names[s].toUpperCase();
        this.third.draw(`third${s}${name}${odds(info.odds[s])}`, (c, w, h) => {
          plate(c, w, h, CORNER[s], CORNER[s]);
          c.fillStyle = CORNER[s];
          c.fillRect(w * 0.05, h * 0.2, w * 0.012, h * 0.6);
          plainText(c, s === 0 ? "RED CORNER" : "BLUE CORNER", w * 0.28, h * 0.27, h * 0.15, CORNER[s] === CORNER[0] ? "#ff8a95" : "#8db4ff", 900, 0);
          brassText(c, name, w * 0.42, h * 0.62, Math.min(h * 0.36, (w * 1.1) / Math.max(5, name.length)));
          plainText(c, `PAYS ${odds(info.odds[s])}`, w * 0.84, h * 0.62, h * 0.18, "#ffe6f4", 800, 0);
        });
        // lower left, clear of the walker in the middle of the frame; on a narrow (phone) stage the
        // page's sound button sits bottom left, so the plate goes bottom right and a touch smaller
        const narrow = aspect < 1.6;
        const W = narrow ? Math.min(1.3, 0.95 * aspect) : fit(1.3);
        const slide = reduced ? 0 : 0.25 * (1 - t.a);
        const edge = Math.min(aspect, 1.9) - W / 2 - 0.06 + slide;
        this.third.show(t.a, narrow ? edge : -edge, -0.72, W, H);
      }
      if (pre.tape > 0.01) {
        const key = `tape${info.names.join()}${info.odds.map(odds).join()}${info.chance.join()}`;
        this.tape.draw(key, (c, w, h) => {
          plate(c, w, h, CORNER[0], CORNER[1]);
          brassText(c, "TALE OF THE TAPE", w / 2, h * 0.12, h * 0.085);
          const rows: [string, string, string][] = [
            ["CORNER", "RED", "BLUE"],
            ["PAYS", odds(info.odds[0]), odds(info.odds[1])],
            ["WIN CHANCE", ...(info.chance.map((p) => (p === null ? "–" : `${Math.round(p * 100)}%`)) as [string, string])],
            ["BILLING", ...billing(info.chance)],
          ];
          for (const s of [0, 1] as const) {
            const name = info.names[s].toUpperCase();
            const x = s ? w * 0.79 : w * 0.21;
            c.fillStyle = CORNER[s];
            c.fillRect(s ? w * 0.6 : w * 0.02, h * 0.21, w * 0.38, h * 0.012);
            plainText(c, name, x, h * 0.3, Math.min(h * 0.09, (w * 0.62) / Math.max(5, name.length)), "#ffffff", 900, 0.1);
          }
          rows.forEach(([label, a, b], i) => {
            const y = h * (0.45 + i * 0.13);
            c.fillStyle = i % 2 ? "rgba(255,255,255,0.03)" : "rgba(255,255,255,0.07)";
            c.fillRect(w * 0.04, y - h * 0.055, w * 0.92, h * 0.11);
            plainText(c, label, w / 2, y, h * 0.05, "#d6b8e8", 800, 0);
            plainText(c, a, w * 0.21, y, h * 0.065, "#fff1d6", 800, 0);
            plainText(c, b, w * 0.79, y, h * 0.065, "#fff1d6", 800, 0);
          });
        });
        const pop = reduced ? 1 : 0.9 + 0.1 * outBack(pre.tape);
        this.tape.show(pre.tape, 0, -0.3, fit(1.5) * pop, H);
      }
      return;
    }
    if (!f || !plan) return;

    /* the round card */
    if (f.cardT > 0 && f.phase !== "ko") {
      const n = f.phase === "break" ? f.nextRound : f.round;
      const last = n === f.rounds;
      const sub = n === 1 ? `${info.names[0]}  vs  ${info.names[1]}`.toUpperCase() : plan.v3 ? V3_ROUND_LINE : `${FIGHT.roundMs / 1000} SECONDS · KO TO WIN`;
      this.round.draw(`round${n}${sub}`, (c, w, h) => {
        plate(c, w, h, CORNER[0], CORNER[1]);
        plainText(c, "CHOG FIGHT · LIVE", w / 2, h * 0.18, h * 0.08, "#ff8cd0", 900, 0);
        brassText(c, last ? "FINAL ROUND" : `ROUND ${n}`, w / 2, h * 0.5, h * 0.3);
        plainText(c, sub, w / 2, h * 0.8, h * 0.085, "#f6d9ff", 800, 0.1);
      });
      const pop = reduced ? 1 : outBack(f.cardT);
      // round 1's card rides over the intro (instructions, the touch of gloves, the bell), so it sits
      // high and a little smaller, above the faces; the break cards keep the classic spot
      const first = n === 1;
      this.round.show(Math.min(1, f.cardT * 1.4), 0, first ? 0.64 : 0.34, fit(first ? 1.22 : 1.5) * (0.86 + 0.14 * pop), H);
    }

    if (plan.v3) this.v3(f, plan, info, reduced, H, fit, aspect);

    /* the result: after the count and the replay */
    if (f.phase === "ko" && f.koPart === "celebrate") {
      const w = info.winner;
      const name = info.names[w].toUpperCase();
      const r = f.round;
      const at = plan.koHit - (plan.roundStart[r - 1] ?? 0);
      // v3: the same method line as everywhere else (timeline.methodOf)
      const how = plan.v3 ? `BY ${methodOf(plan.script) ?? `KO · R${r}`}` : `BY KO · R${r} ${mmss(at)}`;
      this.winner.draw(`win${name}${how}${w}`, (c, cw, ch) => {
        plate(c, cw, ch, CORNER[w], CORNER[w]);
        winnerCard(c, cw, ch, w, name, how);
      });
      const t = (f.koMs - AWARD.resultMs) / 500;
      this.winner.show(clamp01(t * 1.5), 0, 0.65, fit(1.6) * (0.85 + 0.15 * (reduced ? 1 : outBack(t))), H);
    }
  }

  /** Chog Fight v3's graphics (see the header) */
  private v3(f: FightFrame, plan: FightPlan, info: CardInfo, reduced: boolean, H: number, fit: (want: number) => number, aspect: number) {
    /* the break: the countdown to the bell, until the next round's card */
    const left = breakCountdown(f);
    // (off the picture during a rest's look back: the clock at the top still counts)
    if (left > 0 && f.cardT <= 0 && !f.replay) {
      const n = f.nextRound;
      this.count.draw(`count${n}${left}`, (c, w, h) => {
        plate(c, w, h, CORNER[0], CORNER[1]);
        plainText(c, n === FIGHT_V3.rounds ? "FINAL ROUND IN" : `ROUND ${n} IN`, w / 2, h * 0.25, h * 0.13, "#f6d9ff", 900, 0.12);
        brassText(c, String(left), w / 2, h * 0.64, h * 0.5);
      });
      const into = f.breakMs - f.breakLeftMs;
      this.count.show(clamp01(into / 300), 0, -0.66, fit(0.56), H);
    }
    const o = f.phase === "outro" ? f.outro : null;
    if (!o) return;

    /* a pin's replay (a KO's, and a rest's look back at the round, are fight/overlay.ts's) */
    if (o.kind === "pin" && o.phase === "replay") {
      this.tag.draw("replay", (c, cw, ch) => {
        c.fillStyle = "rgba(20, 5, 24, 0.8)";
        c.beginPath();
        c.roundRect(cw * 0.04, ch * 0.16, cw * 0.92, ch * 0.68, ch * 0.2);
        c.fill();
        c.fillStyle = "#ff3d6e";
        c.beginPath();
        c.arc(cw * 0.17, ch * 0.5, ch * 0.13, 0, Math.PI * 2);
        c.fill();
        plainText(c, "REPLAY · SLOW-MO", cw * 0.57, ch * 0.52, ch * 0.3, "#ffffff", 800, 0);
      });
      const blink = reduced ? 1 : 0.75 + 0.25 * Math.sign(Math.sin((f.koMs / 1000) * Math.PI * 2.2));
      this.tag.show(blink * clamp01(o.t * 8), 0, 0.86, fit(0.62), H);
    }

    /* a decision: to the judges, the cards one at a time with their corners, the suspense */
    const D = FIGHT_V3.decision;
    if (o.kind === "decision" && (o.phase === "cards" || o.phase === "suspense") && plan.end.how === "decision") {
      const cards = plan.end.cards;
      const shownCards = o.cardsShown;
      const sus = o.phase === "suspense";
      const verdict = sus ? `BY ${o.split ? "SPLIT" : "UNANIMOUS"} DECISION…` : "";
      const read = cards.slice(0, shownCards);
      this.judges.draw(`judges${read.map(cardLabel).join("|")}${verdict}`, (c, w, h) => {
        plate(c, w, h, CORNER[0], CORNER[1]);
        if (verdict) plainText(c, verdict, w / 2, h * 0.14, h * 0.13, "#ff8cd0", 900, 0.08);
        else brassText(c, "TO THE JUDGES", w / 2, h * 0.14, h * 0.13);
        read.forEach((card, k) => {
          const y = h * (0.35 + k * 0.235);
          const up = card[0] > card[1] ? 0 : card[1] > card[0] ? 1 : null;
          c.fillStyle = "rgba(255,255,255,0.07)";
          c.fillRect(w * 0.05, y - h * 0.105, w * 0.9, h * 0.21);
          // the higher score sits on its corner's colour
          if (up !== null) {
            c.fillStyle = CORNER[up];
            c.fillRect(w * (up ? 0.65 : 0.235), y - h * 0.105, w * 0.3, h * 0.21);
          }
          plainText(c, `JUDGE ${k + 1}`, w * 0.142, y, h * 0.085, "#ffd9a0", 800, 0.06);
          plainText(c, `${card[0]} RED`, w * 0.385, y, h * 0.18, up === 0 ? "#ffffff" : "#ff9aa4", 900, 0.1);
          plainText(c, "–", w * 0.593, y, h * 0.18, "#fff1d6", 900, 0.1);
          plainText(c, `${card[1]} BLUE`, w * 0.8, y, h * 0.18, up === 1 ? "#ffffff" : "#9dbdff", 900, 0.1);
        });
      });
      const into = f.koMs - D.cardsAt;
      const pop = reduced ? 1 : 0.9 + 0.1 * outBack(into / 400);
      // fades as the lights go down for the last beat of the suspense
      const a = clamp01(into / 250) * (1 - (sus ? 0.25 * o.t : 0));
      // low in the frame: the three faces above it are the suspense
      this.judges.show(a, 0, -0.52, fit(1.85) * pop, H);
    }

    /* the winner card: only from the official end (a pin's celebration, a decision's raise) */
    const w = shown(f, info.winner);
    const at = o.kind === "decision" ? (o.phase === "raise" || o.phase === "celebrate" ? f.koMs - D.raiseAt - 350 : -1) : o.phase === "celebrate" ? f.koMs - (FIGHT_V3.pin.bellMs + FIGHT_V3.pin.replayMs) : -1;
    if (w >= 0 && at >= 0) {
      const method = methodOf(plan.script) ?? "";
      const how = o.kind === "decision" ? method : `BY ${method}`;
      const name = info.names[w].toUpperCase();
      this.winner.draw(`win${name}${how}${w}`, (c, cw, ch) => {
        plate(c, cw, ch, CORNER[w], CORNER[w]);
        winnerCard(c, cw, ch, w, name, how);
      });
      const t = at / 500;
      this.winner.show(clamp01(t * 1.5), 0, 0.65, fit(1.6) * (0.85 + 0.15 * (reduced ? 1 : outBack(t))), H);
    }
  }

  dispose() {
    for (const p of this.all) p.dispose();
  }
}
