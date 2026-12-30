/**
 * The house's own paintwork, on one canvas and so one draw call a room: the graffiti wall, the words
 * on the office gate, and the museum's labels and wall texts. The Monanimals are the site's own
 * drawings; the collections they belong with are hand-painted name tags, with their pictures pasted
 * up only once the NFT wall's have arrived through /api/tour/img (none are kept in the repo).
 */
import { drawMon } from "@/casino/character/monArt";
import { calloutFont, uiFont } from "@/games/arena/ui/three/crowd/faces";
import { GALLERY, MUSEUM_CARDS } from "../data";
import { type G, fitFont, heart, rr } from "./ink";
import type { UvRect } from "./kit";

export const ART_SIZE = 1024;
/** the words on the office's gate, exactly as the house wants them */
export const GATE_WORDS = "Only simps officers are allowed";

const LABEL = { w: 256, h: 72, y: 608 } as const;
const REGION = {
  graffiti: [0, 0, 1024, 480],
  gate: [0, 480, 1024, 128],
  museumCards: [0, 752, 512, 272],
  museumRules: [512, 752, 512, 272],
} as const;
export type ArtId = keyof typeof REGION | `label${number}`;
export function artUv(id: ArtId): UvRect {
  const i = id.startsWith("label") ? Number(id.slice(5)) : -1;
  const [x, y, w, h] = i < 0 ? REGION[id as keyof typeof REGION] : [(i % 4) * LABEL.w, LABEL.y + Math.floor(i / 4) * LABEL.h, LABEL.w, LABEL.h];
  return [(x + 1.5) / ART_SIZE, 1 - (y + h - 1.5) / ART_SIZE, (x + w - 1.5) / ART_SIZE, 1 - (y + 1.5) / ART_SIZE];
}

/** the same scatter every time */
function scatter(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export function drawArt(g: G, pic: (id: string) => HTMLImageElement | null, script: (px: number) => string) {
  g.clearRect(0, 0, ART_SIZE, ART_SIZE);
  const within = (x: number, y: number, w: number, h: number, fn: (w: number, h: number) => void) => {
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.translate(x, y);
    fn(w, h);
    g.restore();
  };
  within(...REGION.graffiti, (w, h) => graffiti(g, w, h, pic, script));
  within(...REGION.gate, (w, h) => gate(g, w, h));
  MUSEUM_CARDS.forEach((_, i) => within((i % 4) * LABEL.w, LABEL.y + Math.floor(i / 4) * LABEL.h, LABEL.w, LABEL.h, (w, h) => label(g, w, h, i)));
  within(...REGION.museumCards, (w, h) => panel(g, w, h, "The first eight", ["Monad Cards number 1 to 8", "on the chain, one to a plinth.", "Tap a card to hold it close."], script));
  within(...REGION.museumRules, (w, h) => panel(g, w, h, "Kept, never sold", ["A Monad Card is a thank-you", "from Monad. It can’t be sold", "or sent to anybody else."], script));
}

/** a soft cloud of spray, with its stray dots */
function spray(g: G, x: number, y: number, r: number, color: string, next: () => number) {
  const cloud = g.createRadialGradient(x, y, 0, x, y, r);
  cloud.addColorStop(0, color);
  cloud.addColorStop(1, "rgba(0,0,0,0)");
  g.globalAlpha = 0.75;
  g.fillStyle = cloud;
  g.fillRect(x - r, y - r, r * 2, r * 2);
  g.globalAlpha = 0.8;
  g.fillStyle = color;
  for (let i = 0; i < 46; i++) {
    const a = next() * Math.PI * 2;
    const d = r * (0.5 + next() * 0.7);
    g.beginPath();
    g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, 0.8 + next() * 2.6, 0, 7);
    g.fill();
  }
  g.globalAlpha = 1;
}
/** paint that ran */
function drip(g: G, x: number, y: number, len: number, t: number, color: string) {
  g.fillStyle = color;
  rr(g, x - t / 2, y, t, len, t / 2);
  g.fill();
  g.beginPath();
  g.arc(x, y + len, t * 0.82, 0, 7);
  g.fill();
}

/** where each collection's tag is painted: the two a Monanimal is named for sit by it */
const TAGS: Readonly<Record<string, readonly [number, number, number]>> = {
  "Chog Genesis": [142, 392, -0.07],
  Molandaks: [842, 404, 0.06],
  "Simp Cult": [512, 438, -0.02],
  r3tards: [92, 62, -0.09],
  Skrumpeys: [268, 46, 0.05],
  "The 10k Squad": [456, 64, -0.04],
  Sealuminati: [662, 44, 0.07],
  LilStars: [830, 70, -0.06],
  "The Daks": [952, 36, 0.1],
  "Monafuku Cafe": [308, 446, 0.05],
};
const INKS = ["#ff3fae", "#6e54ff", "#f6c945", "#4fd0c0", "#ff8a3d"] as const;

function graffiti(g: G, w: number, h: number, pic: (id: string) => HTMLImageElement | null, script: (px: number) => string) {
  const next = scatter(9871);
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, "#2a1458");
  bg.addColorStop(0.5, "#3a1a6c");
  bg.addColorStop(1, "#24104c");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  // the wall under the paint: brickwork
  g.strokeStyle = "rgba(255,255,255,.07)";
  g.lineWidth = 3;
  for (let r = 0; r * 40 < h; r++) {
    g.beginPath();
    g.moveTo(0, r * 40);
    g.lineTo(w, r * 40);
    for (let x = (r % 2) * 48; x < w; x += 96) {
      g.moveTo(x, r * 40);
      g.lineTo(x, r * 40 + 40);
    }
    g.stroke();
  }
  for (const [x, y, r, c] of [[150, 220, 190, "#ff3fae"], [512, 300, 220, "#6e54ff"], [860, 230, 190, "#4fd0c0"], [330, 90, 130, "#f6c945"], [720, 130, 140, "#ff8a3d"], [520, 150, 210, "#b01e86"]] as const) spray(g, x, y, r, c, next);

  // pasted-up pictures of the two collections named for a Monanimal, and a few more, once they're in
  const paste = (name: string, x: number, y: number, s: number, turn: number) => {
    const id = GALLERY.find((t) => t.name === name)?.img;
    const img = id ? pic(id) : null;
    if (!img) return;
    g.save();
    g.translate(x, y);
    g.rotate(turn);
    g.fillStyle = "#f7efdd";
    g.fillRect(-s / 2 - 6, -s / 2 - 6, s + 12, s + 12);
    const k = Math.min(img.naturalWidth, img.naturalHeight);
    g.drawImage(img, (img.naturalWidth - k) / 2, (img.naturalHeight - k) / 2, k, k, -s / 2, -s / 2, s, s);
    g.fillStyle = "rgba(246,220,149,.8)";
    g.fillRect(-22, -s / 2 - 16, 44, 18);
    g.restore();
  };
  paste("Chog Genesis", 66, 312, 92, -0.14);
  paste("Molandaks", 958, 318, 92, 0.13);
  paste("r3tards", 70, 150, 82, 0.1);
  paste("Skrumpeys", 952, 148, 82, -0.1);
  paste("The 10k Squad", 360, 108, 68, -0.08);
  paste("The Daks", 690, 106, 68, 0.11);

  // the three Monanimals, big, each on its own splash with a sticker's white edge
  const mon = (k: "chog" | "molandak" | "moyaki", name: string, x: number, y: number, s: number, c: string) => {
    spray(g, x, y, s * 0.72, c, next);
    g.save();
    g.shadowColor = "#fff8ee";
    for (const [dx, dy] of [[5, 0], [-5, 0], [0, 5], [0, -5]]) {
      g.shadowOffsetX = dx;
      g.shadowOffsetY = dy;
      drawMon(g, k, x, y, s);
    }
    g.restore();
    drawMon(g, k, x, y, s);
    g.save();
    g.translate(x, y + s * 0.5);
    g.rotate(-0.05);
    g.font = calloutFont(34);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineWidth = 9;
    g.lineJoin = "round";
    g.strokeStyle = "#14082e";
    g.strokeText(name, 0, 0);
    g.fillStyle = "#fff6d8";
    g.fillText(name, 0, 0);
    g.restore();
  };
  mon("chog", "Chog", 186, 232, 196, "#ff3fae");
  mon("molandak", "Molandak", 838, 232, 196, "#6e54ff");
  mon("moyaki", "Moyaki", 512, 120, 150, "#4fd0c0");

  // SIMP CULT, thrown up across the middle: a fat dark edge, a white one, pink to gold, and it runs
  g.save();
  g.translate(512, 278);
  g.rotate(-0.045);
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  const px = fitFont(g, "Simp Cult", 500, 150, (s) => calloutFont(s));
  const fill = g.createLinearGradient(0, -px * 0.45, 0, px * 0.45);
  fill.addColorStop(0, "#ffe27a");
  fill.addColorStop(0.45, "#ff7ac4");
  fill.addColorStop(1, "#e0218f");
  for (const [t, c] of [[38, "#14082e"], [20, "#fffaf2"], [8, "#3a0f6e"]] as const) {
    g.lineWidth = t;
    g.strokeStyle = c;
    g.strokeText("Simp Cult", 0, 0);
  }
  g.fillStyle = fill;
  g.fillText("Simp Cult", 0, 0);
  for (const [x, l] of [[-206, 34], [-92, 56], [44, 30], [168, 48]] as const) drip(g, x, px * 0.36, l, 9, "#e0218f");
  g.restore();
  for (const [x, y, s, c] of [[318, 196, 42, "#ff3fae"], [712, 192, 34, "#f6c945"], [360, 362, 28, "#4fd0c0"], [674, 366, 40, "#ff3fae"]] as const) heart(g, x, y, s, c);

  // the name tags, lettered by hand
  GALLERY.forEach((t, i) => {
    const at = TAGS[t.name];
    if (!at) return;
    g.save();
    g.translate(at[0], at[1]);
    g.rotate(at[2]);
    const font = i % 2 ? script : (s: number) => calloutFont(s);
    const size = fitFont(g, t.name, 168, 32, font);
    const half = g.measureText(t.name).width / 2 + 14;
    g.fillStyle = "#f7efdd";
    rr(g, -half, -23, half * 2, 46, 8);
    g.fill();
    g.fillStyle = INKS[i % INKS.length];
    g.fillRect(-half, -23, half * 2, 8);
    g.fillStyle = "#1c0b33";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(t.name, 0, 4 + size * 0.02);
    g.restore();
  });
  g.strokeStyle = "#d9b062";
  g.lineWidth = 8;
  g.strokeRect(4, 4, w - 8, h - 8);
}

function gate(g: G, w: number, h: number) {
  g.fillStyle = "#1a0733";
  g.fillRect(0, 0, w, h);
  g.strokeStyle = "#e3b75c";
  g.lineWidth = 8;
  g.strokeRect(6, 6, w - 12, h - 12);
  g.lineWidth = 2;
  g.strokeRect(18, 18, w - 36, h - 36);
  g.fillStyle = "#ffe9b4";
  g.textAlign = "center";
  g.textBaseline = "middle";
  fitFont(g, GATE_WORDS, w - 76, 70, (s) => calloutFont(s));
  g.fillText(GATE_WORDS, w / 2, h / 2 + 3);
}

/** a brass plate on a plinth */
function label(g: G, w: number, h: number, i: number) {
  const bg = g.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, "#f6dc95");
  bg.addColorStop(1, "#c08a2e");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = "rgba(43,19,32,.6)";
  g.lineWidth = 2;
  g.strokeRect(5, 5, w - 10, h - 10);
  g.fillStyle = "#2b1320";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = calloutFont(29);
  g.fillText(`Monad Card #${i + 1}`, w / 2, h * 0.38);
  g.font = uiFont(18, 600);
  g.fillText("Tap to look closer", w / 2, h * 0.74);
}

function panel(g: G, w: number, h: number, title: string, lines: readonly string[], script: (px: number) => string) {
  g.fillStyle = "#f4eede";
  g.fillRect(0, 0, w, h);
  g.strokeStyle = "#c08a2e";
  g.lineWidth = 6;
  g.strokeRect(8, 8, w - 16, h - 16);
  g.fillStyle = "#3a1c86";
  g.textAlign = "center";
  g.textBaseline = "middle";
  fitFont(g, title, w - 60, 54, script);
  g.fillText(title, w / 2, 62);
  g.fillStyle = "#2b1320";
  lines.forEach((t, i) => {
    fitFont(g, t, w - 56, 30, (s) => uiFont(s, 600));
    g.fillText(t, w / 2, 134 + i * 44);
  });
}
