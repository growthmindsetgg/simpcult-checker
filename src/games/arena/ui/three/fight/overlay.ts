/**
 * The broadcast graphics over a fight, drawn in the 3D scene (so they ride the same post chain
 * and fade with the stage): the round card and the bell, a small round/clock bug, the ref's count
 * over a knockdown, the KO card and the replay tag, the winner's card, and the callouts ("BIG
 * HOOK!", "3-HIT COMBO!", "SLIPPED IT!").
 *
 * Each graphic is one plane with its own canvas, redrawn only when its text changes, parented to
 * a group that follows the camera at 1 m. Everything is read from the FightFrame, so it's a pure
 * function of the show clock like the fighters are.
 *
 * The big plates over a knockdown and a KO keep clear of the fighters: the world passes where
 * each fighter is on screen (`bodies`), and the plate takes the spot that covers the one on the
 * canvas least (the winner second), shrinking on a narrow (phone) stage when it has to.
 */
import { CanvasTexture, Color, Group, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, Vector3, type PerspectiveCamera } from "three";
import { FIGHT_RESTS } from "../../../config";
import { FIGHT, type FightFrame } from "../../timeline";
import { boostStage } from "../boost/store";

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const outBack = (t: number) => {
  const u = clamp01(t) - 1;
  return 1 + 2.4 * u * u * u + 1.4 * u * u;
};

/** the callout face for every plate; "ui" (tabular figures) for the clock */
type Face = "callout" | "ui";
const FACES: Record<Face, string> = { callout: "", ui: "" };
/** goes up once the site's faces have loaded: every plate drawn before that is drawn again */
let fontEpoch = 0;
let fontsAsked = false;
export function font(face: Face = "callout"): string {
  if (!FACES[face]) {
    const v = typeof document !== "undefined" ? getComputedStyle(document.documentElement).getPropertyValue(`--font-${face}`).trim() : "";
    FACES[face] = `${v ? `${v}, ` : ""}${face === "callout" ? '"Arial Narrow", ' : ""}system-ui, sans-serif`;
  }
  return FACES[face];
}
/**
 * A canvas never waits for a web font: this resolves (never rejects) once ours are in, to paint again.
 * Each face is asked for alone, without its fallbacks: see onCalloutFont (lib/brand/marks.ts).
 */
export async function canvasFonts(): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  const own = (f: Face) => font(f).split(",")[0];
  await Promise.allSettled([document.fonts.load(`800 40px ${own("callout")}`), document.fonts.load(`700 40px ${own("ui")}`)]);
}
function askFonts() {
  if (fontsAsked) return;
  fontsAsked = true;
  void canvasFonts().then(() => fontEpoch++);
}

/** one canvas-textured plane; `aspect` is its width / height */
export class Plate {
  mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private tex: CanvasTexture;
  private key = "";
  constructor(
    readonly w: number,
    readonly h: number,
    order: number,
  ) {
    askFonts();
    this.canvas = document.createElement("canvas");
    this.canvas.width = w;
    this.canvas.height = h;
    this.ctx = this.canvas.getContext("2d")!;
    this.tex = new CanvasTexture(this.canvas);
    this.tex.colorSpace = SRGBColorSpace;
    this.tex.anisotropy = 4;
    const mat = new MeshBasicMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false, fog: false, opacity: 0 });
    this.mesh = new Mesh(new PlaneGeometry(1, h / w), mat);
    this.mesh.renderOrder = 1000 + order;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  draw(key: string, fn: (c: CanvasRenderingContext2D, w: number, h: number) => void) {
    key = `${fontEpoch}|${key}`;
    if (key === this.key) return;
    this.key = key;
    this.ctx.clearRect(0, 0, this.w, this.h);
    fn(this.ctx, this.w, this.h);
    this.tex.needsUpdate = true;
  }
  /** place at (x, y) in units of the visible half-height, `width` likewise, with an alpha */
  show(alpha: number, x: number, y: number, width: number, H: number, rot = 0) {
    const m = this.mesh;
    m.visible = alpha > 0.01;
    m.material.opacity = alpha;
    m.position.set(x * H, y * H, -1);
    m.scale.setScalar(Math.max(1e-4, width * H));
    m.rotation.z = rot;
  }
  dispose() {
    this.tex.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/* ── drawing ────────────────────────────────────────────────────────────────────────────── */

export function brassText(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, weight = 900) {
  c.font = `${weight} ${size}px ${font()}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.lineJoin = "round";
  c.lineWidth = size * 0.16;
  c.strokeStyle = "rgba(24, 6, 28, 0.95)";
  c.strokeText(text, x, y);
  const g = c.createLinearGradient(0, y - size * 0.5, 0, y + size * 0.5);
  g.addColorStop(0, "#fff6d8");
  g.addColorStop(0.45, "#ffd27a");
  g.addColorStop(0.55, "#e99a2c");
  g.addColorStop(1, "#ffcf6e");
  c.fillStyle = g;
  c.fillText(text, x, y);
}

/** `maxW`: the widest the text may be, outline included; longer text is drawn smaller to fit */
export function plainText(c: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, fill: string, weight = 800, stroke = 0.14, maxW = Infinity, face: Face = "callout") {
  c.font = `${weight} ${size}px ${font(face)}`;
  if (maxW < Infinity) {
    const w = c.measureText(text).width + size * stroke;
    if (w > maxW) {
      size *= maxW / w;
      c.font = `${weight} ${size}px ${font(face)}`;
    }
  }
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.lineJoin = "round";
  if (stroke > 0) {
    c.lineWidth = size * stroke;
    c.strokeStyle = "rgba(20, 5, 24, 0.92)";
    c.strokeText(text, x, y);
  }
  c.fillStyle = fill;
  c.fillText(text, x, y);
}

export function ribbon(c: CanvasRenderingContext2D, w: number, h: number, inset: number) {
  // a dark velvet plate with a brass rule top and bottom
  const y0 = h * inset;
  const y1 = h * (1 - inset);
  const g = c.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, "rgba(58, 14, 52, 0.9)");
  g.addColorStop(1, "rgba(22, 6, 26, 0.9)");
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(w * 0.04, y0);
  c.lineTo(w * 0.96, y0);
  c.lineTo(w, (y0 + y1) / 2);
  c.lineTo(w * 0.96, y1);
  c.lineTo(w * 0.04, y1);
  c.lineTo(0, (y0 + y1) / 2);
  c.closePath();
  c.fill();
  c.fillStyle = "#e8b04e";
  c.fillRect(w * 0.06, y0, w * 0.88, h * 0.018);
  c.fillRect(w * 0.06, y1 - h * 0.018, w * 0.88, h * 0.018);
}

function bell(c: CanvasRenderingContext2D, x: number, y: number, s: number) {
  const g = c.createLinearGradient(x - s, 0, x + s, 0);
  g.addColorStop(0, "#9a6416");
  g.addColorStop(0.4, "#ffe29a");
  g.addColorStop(1, "#b9781f");
  c.fillStyle = g;
  c.strokeStyle = "rgba(20,5,24,0.95)";
  c.lineWidth = s * 0.12;
  c.beginPath();
  c.moveTo(x - s * 0.95, y + s * 0.62);
  c.quadraticCurveTo(x - s * 0.72, y + s * 0.4, x - s * 0.62, y - s * 0.1);
  c.quadraticCurveTo(x - s * 0.55, y - s * 0.82, x, y - s * 0.86);
  c.quadraticCurveTo(x + s * 0.55, y - s * 0.82, x + s * 0.62, y - s * 0.1);
  c.quadraticCurveTo(x + s * 0.72, y + s * 0.4, x + s * 0.95, y + s * 0.62);
  c.closePath();
  c.stroke();
  c.fill();
  c.beginPath();
  c.arc(x, y + s * 0.74, s * 0.2, 0, Math.PI * 2);
  c.stroke();
  c.fill();
}

const fmtClock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export type OverlayInfo = { names: [string, string]; colors: [string, string]; winner: number };

/**
 * The lowest edge (NDC y) of the page's own row over the stage: the corner tags and the health
 * bars (ui/FightBars.tsx). They are a fixed height in px, so on a phone's small stage they reach further down.
 */
export const barsBottom = (aspect: number) => (aspect < 1.5 ? 0.58 : 0.78);

/** a fighter's extent on screen, in the overlay's units (x: NDC × aspect, y: NDC) */
export type ScreenBox = { x0: number; y0: number; x1: number; y1: number };

const tmpV = new Vector3();
/** the screen box of a few world-space spheres (a fighter's body parts), or null when behind the camera */
export function screenBox(camera: PerspectiveCamera, parts: { p: Vector3; r: number }[]): ScreenBox | null {
  camera.updateMatrixWorld();
  const H = Math.tan((camera.fov * Math.PI) / 360);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const { p, r } of parts) {
    tmpV.copy(p).applyMatrix4(camera.matrixWorldInverse);
    const depth = -tmpV.z;
    if (depth < 0.05) continue;
    const x = tmpV.x / (depth * H);
    const y = tmpV.y / (depth * H);
    const rr = r / (depth * H);
    x0 = Math.min(x0, x - rr);
    x1 = Math.max(x1, x + rr);
    y0 = Math.min(y0, y - rr);
    y1 = Math.max(y1, y + rr);
  }
  return x0 === Infinity ? null : { x0, y0, x1, y1 };
}

type Spot = { x: number; y: number; s: number };
const overlap = (a: ScreenBox, b: ScreenBox) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/**
 * Where a plate of `w` × `h` (its lettering's extent) covers the `avoid` boxes least, weighted;
 * spots nearer the first are preferred a little, and the frame's edges are respected. Sticky: the
 * current spot stays unless another is clearly better.
 */
function bestSpot(cur: Spot | null, spots: Spot[], w: number, h: number, aspect: number, avoid: { b: ScreenBox | null; k: number }[], topMax = 0.96): Spot {
  const rect = (c: Spot): ScreenBox => ({ x0: c.x - (w * c.s) / 2, x1: c.x + (w * c.s) / 2, y0: c.y - (h * c.s) / 2, y1: c.y + (h * c.s) / 2 });
  const score = (c: Spot) => {
    const r = rect(c);
    const area = (r.x1 - r.x0) * (r.y1 - r.y0);
    let sc = 0;
    for (const { b, k } of avoid) if (b) sc += (k * overlap(r, b)) / area;
    // stay inside the frame, off the clock bug, near the usual spot, and as big as it can be
    const out = Math.max(0, Math.abs(c.x) + (w * c.s) / 2 - aspect * 0.97) + Math.max(0, c.y + (h * c.s) / 2 - topMax, -c.y + (h * c.s) / 2 - 0.96);
    sc += out * 6;
    sc += 0.6 * (overlap(r, { x0: -0.3, x1: 0.3, y0: 0.78, y1: 0.95 }) / area);
    sc += 0.08 * Math.hypot(c.x - spots[0].x, c.y - spots[0].y) + 0.35 * (1 - c.s);
    return sc;
  };
  let best = spots[0];
  let bs = score(best);
  for (const c of spots.slice(1)) {
    const v = score(c);
    if (v < bs - 1e-6) {
      best = c;
      bs = v;
    }
  }
  if (cur && score(cur) <= bs + 0.12) return cur;
  return best;
}

export class FightOverlay {
  group = new Group();
  private card = new Plate(1024, 384, 5);
  private bellP = new Plate(512, 256, 4);
  private bug = new Plate(512, 128, 1);
  private count = new Plate(512, 512, 6);
  private ko = new Plate(1024, 420, 7);
  private tag = new Plate(512, 128, 3);
  private callout = new Plate(1024, 256, 2);
  private accent = [new Color(), new Color()];
  /** show the round/clock bug (the shell may draw its own HUD instead) */
  clock = true;
  /** show the round cards and the winner's card (Chog Fight draws its own broadcast versions) */
  cards = true;
  winCard = true;
  /** one more on-screen box the knockdown count and the K.O. plate keep off (Chog Fight's referee); none by default */
  avoidAlso: ScreenBox | null = null;
  /** where the KO and knockdown plates sit now (eased toward their chosen spots) */
  private koAt: Spot | null = null;
  private koGoal: Spot | null = null;
  private downAt: Spot | null = null;
  /** the callout on screen (its show ms), and whether it stands on the other fighter's side */
  private coAt = -1;
  private coFlip = false;
  private downGoal: Spot | null = null;
  private lastMs = 0;

  constructor() {
    for (const p of [this.card, this.bellP, this.bug, this.count, this.ko, this.tag, this.callout]) this.group.add(p.mesh);
  }

  /** hide everything (betting) */
  hide() {
    for (const p of [this.card, this.bellP, this.bug, this.count, this.ko, this.tag, this.callout]) p.mesh.visible = false;
  }

  /** ease a plate toward its spot (a jump when the clock is held or jumps) */
  private ease(at: Spot | null, goal: Spot, dt: number): Spot {
    if (!at || dt <= 0 || dt > 250) return { ...goal };
    const k = 1 - Math.exp(-dt / 140);
    return { x: at.x + (goal.x - at.x) * k, y: at.y + (goal.y - at.y) * k, s: at.s + (goal.s - at.s) * k };
  }

  /** `ms`: the show clock the frame was taken at; `bodies`: each fighter's box on screen, when the world knows it */
  update(camera: PerspectiveCamera, f: FightFrame | null, ms: number, info: OverlayInfo, reduced: boolean, bodies?: [ScreenBox | null, ScreenBox | null]) {
    this.group.position.copy(camera.position);
    this.group.quaternion.copy(camera.quaternion);
    const dt = ms - this.lastMs;
    this.lastMs = ms;
    if (!f) return this.hide();
    const H = Math.tan((camera.fov * Math.PI) / 360);
    const aspect = camera.aspect || 1.6;
    // widths are capped by the frame width on narrow (phone) stages
    const fit = (want: number) => Math.min(want, 1.9 * aspect);
    const top = 1 - 0.14;
    this.accent[0].set(info.colors[0]);
    this.accent[1].set(info.colors[1]);

    /* the round card */
    if (this.cards && f.cardT > 0 && f.phase !== "ko") {
      const n = f.phase === "break" ? f.nextRound : f.round;
      const last = n === f.rounds;
      this.card.draw(`card${n}${info.names.join()}`, (c, w, h) => {
        ribbon(c, w, h, 0.16);
        brassText(c, last ? "FINAL ROUND" : `ROUND ${n}`, w / 2, h * 0.45, h * 0.34);
        plainText(c, n === 1 ? `${info.names[0]}  vs  ${info.names[1]}`.toUpperCase() : `${FIGHT.roundMs / 1000} SECONDS · KO TO WIN`, w / 2, h * 0.73, h * 0.085, "#f6d9ff", 700, 0.1);
      });
      const pop = reduced ? 1 : outBack(f.cardT);
      // low: both faces stay free at the bell
      this.card.show(Math.min(1, f.cardT * 1.4), 0, -0.62, fit(1.5) * (0.86 + 0.14 * pop), H);
    } else this.card.mesh.visible = false;

    /* the bell */
    if (f.bellMs >= 0 && f.bellMs < 1100 && f.phase !== "intro") {
      this.bellP.draw("bell", (c, w, h) => {
        bell(c, w * 0.24, h * 0.5, h * 0.34);
        plainText(c, "DING DING", w * 0.64, h * 0.52, h * 0.24, "#ffe6a8", 900, 0.14);
      });
      const a = 1 - clamp01((f.bellMs - 700) / 400);
      const wob = reduced ? 0 : 0.12 * Math.sin(f.bellMs / 38) * Math.exp(-f.bellMs / 420);
      this.bellP.show(a, 0, Math.min(top - 0.2, barsBottom(aspect) - 0.14), fit(0.62), H, wob);
    } else this.bellP.mesh.visible = false;

    /* the round/clock bug (gone once the fight is over: the winner's card takes its place) */
    if (this.clock && f.phase !== "intro" && f.phase !== "outro" && !(f.phase === "ko" && f.koPart !== "count")) {
      // (the longer rests count down to the next bell)
      const label = f.phase === "break" ? (f.breakMs >= FIGHT_RESTS.chogMs[0] ? `R${f.nextRound} IN ${fmtClock(f.breakLeftMs)}` : `END OF R${f.round}`) : f.phase === "ko" ? `R${f.round} · KO` : `R${f.round} · ${fmtClock(f.roundLeftMs)}`;
      this.bug.draw(label, (c, w, h) => {
        c.fillStyle = "rgba(24, 7, 28, 0.82)";
        c.beginPath();
        c.roundRect(w * 0.06, h * 0.12, w * 0.88, h * 0.76, h * 0.22);
        c.fill();
        c.strokeStyle = "rgba(232, 176, 78, 0.9)";
        c.lineWidth = h * 0.04;
        c.stroke();
        plainText(c, label, w / 2, h * 0.52, h * 0.42, "#fff1d6", 700, 0, Infinity, "ui");
      });
      this.bug.show(1, 0, top, fit(0.42), H);
    } else this.bug.mesh.visible = false;

    /* where the callout goes, so the count can keep clear of it */
    const co = f.phase === "fight" ? f.callout : null;
    if (co && co.at !== this.coAt) {
      this.coAt = co.at;
      // a power boost's sign floats on that side: the callout takes the other one, and stands below it
      this.coFlip = boostStage.levelOn(co.by).k > 0 && !(boostStage.levelOn(1 - co.by).k > 0);
    }
    // toward the caller's side, but never past the screen edge on a narrow (portrait) view
    const coW = co ? fit(co.level === 2 ? 1.05 : 0.85) : 0;
    const coX = co ? ((co.by === 0) !== this.coFlip ? -1 : 1) * Math.max(0, Math.min(0.5, 0.42 * aspect, aspect * 0.98 - coW / 2)) : 0;
    const coY = this.coFlip ? 0.26 : 0.46;
    const coBox: ScreenBox | null = co ? { x0: coX - coW * 0.35, x1: coX + coW * 0.35, y0: coY - 0.08, y1: coY + 0.14 } : null;

    /* the knockdown count */
    if (f.down && f.down.count > 0) {
      const n = f.down.count;
      this.count.draw(`n${n}`, (c, w, h) => {
        plainText(c, "DOWN", w / 2, h * 0.2, h * 0.13, "#ffb3d9", 900, 0.16);
        brassText(c, String(n), w / 2, h * 0.58, h * 0.52);
      });
      const on = f.down.who;
      const W = fit(0.5);
      const sx = Math.min(0.62, 0.55 * aspect);
      // only on the side of the one who is down: beside the other it reads as his count
      const lies = bodies?.[on] ?? null;
      const other = bodies?.[1 - on] ?? null;
      const cx = lies ? (lies.x0 + lies.x1) / 2 : 0;
      const side = lies && other ? (cx < (other.x0 + other.x1) / 2 ? -1 : 1) : on === 0 ? -1 : 1;
      const spots: Spot[] = [
        { x: side * sx, y: 0.12, s: 1 },
        { x: side * sx, y: 0.5, s: 0.85 },
        { x: side * (aspect - 0.3), y: 0.55, s: 0.7 },
        { x: side * (aspect - 0.3), y: -0.55, s: 0.7 },
      ];
      if (lies) spots.push({ x: cx, y: lies.y1 + 0.2, s: 0.85 }, { x: cx, y: lies.y0 - 0.2, s: 0.85 });
      this.downGoal = bodies ? bestSpot(this.downGoal, spots, W * 0.8, W * 0.85, aspect, [{ b: bodies[on], k: 3 }, { b: bodies[1 - on], k: 1 }, { b: this.avoidAlso, k: 1 }, { b: coBox, k: 2 }], barsBottom(aspect)) : spots[0];
      this.downAt = this.ease(this.downAt, this.downGoal, dt);
      this.count.show(1, this.downAt.x, this.downAt.y, W * this.downAt.s, H);
    } else {
      this.count.mesh.visible = false;
      this.downAt = this.downGoal = null;
    }

    /* KO, the replay tag, the winner */
    if (f.phase === "ko") {
      const w = info.winner;
      if (f.koPart === "count") {
        // on a phone the plate is small: the count under the lettering gets bigger so it still reads
        const narrow = aspect < 1.2;
        this.ko.draw(`ko${f.koCount}${narrow ? "n" : ""}`, (c, cw, ch) => {
          brassText(c, "K.O.!", cw / 2, ch * 0.42, ch * 0.56);
          if (f.koCount > 0) plainText(c, Array.from({ length: f.koCount }, (_, i) => i + 1).join(" · "), cw / 2, ch * (narrow ? 0.86 : 0.85), ch * (narrow ? 0.17 : 0.1), "#ffe0f2", 800, 0.12);
        });
        const pop = reduced ? 1 : outBack(f.koMs / 380);
        const W = fit(1.45);
        const edge = Math.max(0, aspect - 0.62);
        const spots: Spot[] = [
          { x: 0, y: 0.2, s: 1 },
          { x: 0, y: 0.5, s: 0.85 },
          { x: 0, y: 0.62, s: 0.7 },
          { x: 0, y: -0.5, s: 0.85 },
          { x: 0, y: -0.62, s: 0.7 },
          { x: -edge, y: 0.6, s: 0.6 },
          { x: edge, y: 0.6, s: 0.6 },
          { x: -edge, y: -0.6, s: 0.6 },
          { x: edge, y: -0.6, s: 0.6 },
        ];
        // the lettering ("K.O.!" and the count under it) fills about 70% × 85% of the plate
        const loser = 1 - w;
        this.koGoal = bodies ? bestSpot(this.koGoal, spots, W * 0.7, W * (420 / 1024) * 0.85, aspect, [{ b: bodies[loser], k: 3 }, { b: bodies[w], k: 1 }, { b: this.avoidAlso, k: 1 }]) : spots[0];
        this.koAt = this.ease(this.koAt, this.koGoal, dt);
        this.ko.show(clamp01(f.koMs / 160), this.koAt.x, this.koAt.y, W * this.koAt.s * (0.7 + 0.3 * pop), H, reduced ? 0 : -0.05 * (1 - clamp01(f.koMs / 380)));
      } else if (f.koPart === "celebrate" && this.winCard) {
        const name = info.names[w].toUpperCase();
        this.ko.draw(`win${name}${info.colors[w]}`, (c, cw, ch) => {
          ribbon(c, cw, ch, 0.18);
          brassText(c, `${name} WINS`, cw / 2, ch * 0.44, Math.min(ch * 0.3, (cw * 1.5) / Math.max(6, name.length + 5)));
          plainText(c, "BY KNOCKOUT", cw / 2, ch * 0.7, ch * 0.09, info.colors[w], 900, 0.18);
        });
        const t = (f.koMs - FIGHT.countMs - FIGHT.replayMs) / 500;
        this.ko.show(clamp01(t * 1.5), 0, 0.62, fit(1.25) * (0.85 + 0.15 * (reduced ? 1 : outBack(t))), H);
      } else this.ko.mesh.visible = false;
      if (f.koPart !== "count") this.koAt = this.koGoal = null;
    } else {
      this.ko.mesh.visible = false;
      this.koAt = this.koGoal = null;
    }
    // the replay tag: over the KO's replay, and a rest's look back at the round
    if (f.replay && (f.phase === "break" || f.koPart === "replay")) {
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
      const blink = reduced ? 1 : 0.75 + 0.25 * Math.sign(Math.sin(((f.replay.t * FIGHT.replayMs) / 1000) * Math.PI * 2.2));
      // top centre, clear of the name tags at every size: where the clock was (it's gone after a KO), or
      // under it in a rest
      this.tag.show(blink * clamp01(f.replay.t * 8), 0, f.phase === "break" ? top - 0.17 : top, fit(0.62), H);
    } else this.tag.mesh.visible = false;

    /* callouts */
    if (co) {
      const age = ms - co.at;
      const col = `#${this.accent[co.by].getHexString()}`;
      this.callout.draw(`${co.text}${co.by}${col}`, (c, w, h) => {
        // long calls ("GROUND AND POUND!", "CROSSBODY OFF THE TOP!") shrink to the plate instead of running off it
        plainText(c, co.text, w / 2, h * 0.5, h * (co.level === 2 ? 0.5 : co.level === 1 ? 0.42 : 0.34), co.level >= 1 ? "#fff3c4" : "#ffe3f3", 900, 0.16, w * 0.94);
        c.fillStyle = col;
        c.fillRect(w * 0.3, h * 0.86, w * 0.4, h * 0.05);
      });
      const side = co.by === 0 ? -1 : 1;
      const a = clamp01(age / 90) * (1 - clamp01((age - 1100) / 300));
      const pop = reduced ? 1 : 0.85 + 0.15 * outBack(age / 220);
      const rise = reduced ? 0 : 0.05 * clamp01(age / 1400);
      this.callout.show(a, coX, coY + rise, coW * pop, H, reduced ? 0 : side * -0.04);
    } else this.callout.mesh.visible = false;
  }

  dispose() {
    for (const p of [this.card, this.bellP, this.bug, this.count, this.ko, this.tag, this.callout]) p.dispose();
  }
}

