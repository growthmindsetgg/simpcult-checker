/**
 * Every sign, screen and picture in the tour, drawn on canvases (nothing is downloaded but the
 * site's own mascots, and the pictures of /api/tour/img, which are painted in as they arrive).
 *
 * One 2048 atlas carries the lettering of all three rooms, so a room's signs are one draw call. The
 * things that change (the board's highlight, the big screen, the NFT frames, the cards) have a canvas
 * each, so only that one is sent to the card again.
 */
import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from "three";
import { drawMon, monArtReady } from "@/casino/character/monArt";
import { loadSignFont } from "@/casino/scene/textures";
import { calloutFont, uiFont, onFaces } from "@/games/arena/ui/three/crowd/faces";
import { BRAND, drawMonadGlyph, drawSimpEyes } from "@/lib/brand/marks";
import { turnBoard, tour } from "../store";
import { BOARD_COLS, BOARD_PAGE, BOARD_ROWS, BOARD_SLIDES, ECOSYSTEM, FOUNDERS, GALLERY, GALLERY_COLS, MUSEUM_CARDS, pictureSrc } from "../data";
import { EMOJI, type Emoji } from "../hours";
import type { Slide } from "../slides";
import { ART_SIZE, drawArt } from "./art";
import { type G, fitFont, heart, rr } from "./ink";
import type { UvRect } from "./kit";
import { drawSlide, screenSize } from "./projector";

function canvas(w: number, h: number): [HTMLCanvasElement, G] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}
function texture(c: HTMLCanvasElement, aniso = 8): CanvasTexture {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.anisotropy = aniso;
  return t;
}

/* ── lettering ───────────────────────────────────────────────────────────────────────── */

/** the house face for brand signs: the page's Bodoni when it's in, the sign font's own copy otherwise */
function bodoni(px: number, weight = 600, italic = false): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--font-bodoni").trim();
  return `${italic ? "italic " : ""}${weight} ${px}px ${v ? `${v}, ` : ""}"Bodoni Moda Variable", SimpSignBodoni, Didot, "Bodoni 72", Georgia, serif`;
}
/** a neon tube's lettering: a coloured edge and a white-hot middle. The glow around it is drawn too, for phones without bloom. */
function neon(g: G, text: string, x: number, y: number, w: number, h: number, color: string, hot: string, font: (px: number) => string) {
  const px = fitFont(g, text, w * 0.86, h * 0.62, font);
  g.save();
  g.textAlign = "center";
  g.textBaseline = "middle";
  const cx = x + w / 2;
  const cy = y + h / 2 + px * 0.04;
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.shadowColor = color;
  g.fillStyle = color;
  for (const [blur, a] of [[h * 0.26, 0.55], [h * 0.12, 0.7], [h * 0.045, 1]]) {
    g.globalAlpha = a;
    g.shadowBlur = blur;
    g.fillText(text, cx, cy);
  }
  g.globalAlpha = 1;
  g.shadowBlur = 0;
  g.fillStyle = hot;
  g.fillText(text, cx, cy);
  g.restore();
}

/* ── the sign atlas ──────────────────────────────────────────────────────────────────── */

const SIZE = 2048;
const REGION = {
  museum: [0, 0, 1024, 200],
  office: [1024, 0, 640, 200],
  simp: [1664, 0, 384, 200],
  streetMonad: [0, 200, 1024, 220],
  streetCategory: [1024, 200, 1024, 220],
  atmHead: [0, 420, 512, 128],
  slotTop: [512, 420, 768, 128],
  deskSign: [1280, 420, 768, 128],
  atmScreen: [0, 548, 512, 384],
  slotReel: [512, 548, 512, 384],
  arena: [1024, 548, 1024, 384],
  felt21: [0, 932, 1024, 512],
  wheel: [1024, 932, 512, 512],
  layout: [1536, 932, 512, 512],
  medallion: [0, 1444, 512, 512],
  rug: [512, 1444, 512, 512],
  halo: [1024, 1444, 256, 256],
  shadow: [1280, 1444, 256, 256],
  whiteboard: [1536, 1444, 512, 256],
  mat: [1024, 1700, 256, 256],
  poster: [1280, 1700, 256, 340],
  atmFoot: [1536, 1700, 512, 128],
  // the street: what a lit window shows, the shine on the shopfronts' glass, leaves and blossom
  paneBlind: [1536, 1828, 128, 212],
  paneCurtain: [1664, 1828, 128, 212],
  paneStudio: [1792, 1828, 128, 212],
  paneLamp: [1920, 1828, 128, 212],
  sheen: [0, 1956, 256, 92],
  leafA: [256, 1956, 92, 92],
  leafB: [348, 1956, 92, 92],
  bloomA: [440, 1956, 92, 92],
  bloomB: [532, 1956, 92, 92],
  keypad: [624, 1956, 152, 92],
  note: [776, 1956, 194, 92],
} as const satisfies Record<string, readonly [number, number, number, number]>;
export type SignId = keyof typeof REGION;
/** neon stands well clear of its edges, so far off (in the small mips) it can give up more of them */
const CLEAR: ReadonlySet<string> = new Set(["museum", "office", "simp", "atmHead", "atmFoot", "slotTop", "deskSign"]);
/** a sign's place in the atlas, a little in so its neighbour never bleeds over the edge */
export function signUv(id: SignId): UvRect {
  const [x, y, w, h] = REGION[id];
  const p = CLEAR.has(id) ? 14 : 1.5;
  return [(x + p) / SIZE, 1 - (y + h - p) / SIZE, (x + w - p) / SIZE, 1 - (y + p) / SIZE];
}

/** draw one region of the atlas, in its own corner, cut off at its edges */
type At = (id: SignId, fn: (w: number, h: number) => void) => void;

function drawSigns(g: G) {
  g.clearRect(0, 0, SIZE, SIZE);
  const at: At = (id, fn) => {
    const [x, y, w, h] = REGION[id];
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.translate(x, y);
    fn(w, h);
    g.restore();
  };
  const script = (px: number) => bodoni(px, 600, true);
  const roman = (px: number) => bodoni(px, 600);

  at("museum", (w, h) => neon(g, "Monad Museum", 0, 0, w, h, "#8b76ff", "#f1edff", script));
  at("office", (w, h) => neon(g, "The office", 0, 0, w, h, "#ffae45", "#fff3dc", script));
  at("simp", (w, h) => neon(g, "simp", 0, 0, w, h, "#ff3fae", "#ffe9f6", script));

  // over the road: a lit cream box with Monad's own mark, flat and in its own purple, beside plain lettering
  at("streetMonad", (w, h) => {
    g.fillStyle = "#f4f0ff";
    g.fillRect(0, 0, w, h);
    const px = h * 0.62;
    g.font = roman(px);
    const tw = g.measureText("Monad").width;
    const mark = h * 0.56;
    const x0 = (w - tw - mark - h * 0.24) / 2;
    drawMonadGlyph(g, x0, (h - mark) / 2, mark, mark);
    g.fillStyle = BRAND.monadInk;
    g.textBaseline = "middle";
    g.fillText("Monad", x0 + mark + h * 0.24, h / 2 + px * 0.04);
  });
  at("streetCategory", (w, h) => {
    g.fillStyle = "#161226";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#f7efdd";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const px = fitFont(g, "Category Labs", w * 0.84, h * 0.56, roman);
    g.fillText("Category Labs", w / 2, h / 2 + px * 0.04);
  });

  at("atmHead", (w, h) => neon(g, "Dirol ATM", 0, 0, w, h, "#4fc8f0", "#eafcff", (px) => calloutFont(px)));
  at("slotTop", (w, h) => neon(g, "The Simp Machine", 0, 0, w, h, "#ff3fae", "#ffeaf6", script));
  at("deskSign", (w, h) => neon(g, "Roulette and 21", 0, 0, w, h, "#ffae45", "#fff3dc", script));

  at("atmScreen", (w, h) => drawAtmScreen(g, w, h));
  at("atmFoot", (w, h) => neon(g, "Swap and top up", 0, 0, w, h, "#4fc8f0", "#eafcff", (px) => calloutFont(px)));
  // the keys' lettering, cut out: it lies on the real keys (atm.ts)
  at("keypad", (w, h) => {
    g.textAlign = "center";
    g.textBaseline = "middle";
    ["1", "2", "3", "X", "4", "5", "6", "C", "7", "8", "9", "OK", "", "0", "", ""].forEach((s, i) => {
      g.fillStyle = "#1c0f52";
      g.font = calloutFont(s === "OK" ? 19 : 22);
      g.fillText(s, ((i % 4) + 0.5) * (w / 4), (Math.floor(i / 4) + 0.5) * (h / 4) + 1);
    });
  });
  // a note out of the slot: the casino's own paper, nobody's money
  at("note", (w, h) => {
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, "#cbbcff");
    bg.addColorStop(1, "#9c86f0");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "#4a2cc4";
    g.lineWidth = 3;
    g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = "#efe9ff";
    g.beginPath();
    g.ellipse(w / 2, h / 2, 40, 28, 0, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = "#3a1fa8";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = calloutFont(28);
    g.fillText("MON", w / 2, h / 2 + 2);
    for (const k of [-1, 1]) heart(g, w / 2 + k * 66, h / 2, 20, "#ff5cb8");
  });

  at("slotReel", (w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#d9c7a5");
    bg.addColorStop(0.5, "#fffaf0");
    bg.addColorStop(1, "#d0bc97");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    const c = w / 3;
    const kinds = ["molandak", "chog", "moyaki"] as const;
    for (let i = 0; i < 3; i++) {
      for (let j = -1; j < 2; j++) {
        const cx = c * (i + 0.5);
        const cy = h / 2 + j * h * 0.52;
        if (j === 0) drawMon(g, kinds[i], cx, cy, c * 1.02);
        else if ((i + j) % 2) heart(g, cx, cy, c * 0.5, "#e0218f");
        else {
          g.font = roman(c * 0.8);
          g.textAlign = "center";
          g.textBaseline = "middle";
          g.fillStyle = "#6e54ff";
          g.fillText("7", cx, cy);
        }
      }
      if (i) {
        const s = g.createLinearGradient(c * i - 9, 0, c * i + 9, 0);
        s.addColorStop(0, "rgba(43,19,32,0)");
        s.addColorStop(0.5, "rgba(43,19,32,.85)");
        s.addColorStop(1, "rgba(43,19,32,0)");
        g.fillStyle = s;
        g.fillRect(c * i - 9, 0, 18, h);
      }
    }
    const sh = g.createLinearGradient(0, 0, 0, h);
    sh.addColorStop(0, "rgba(43,19,32,.8)");
    sh.addColorStop(0.3, "rgba(43,19,32,0)");
    sh.addColorStop(0.7, "rgba(43,19,32,0)");
    sh.addColorStop(1, "rgba(43,19,32,.8)");
    g.fillStyle = sh;
    g.fillRect(0, 0, w, h);
  });

  // the cube over the ring: the three live games
  at("arena", (w, h) => {
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, "#2c0e6b");
    bg.addColorStop(1, "#6a1168");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#ffd9f0";
    g.textBaseline = "middle";
    g.font = calloutFont(118);
    g.fillText("Live arena", 48, 84);
    g.fillStyle = "#ff3fae";
    g.beginPath();
    g.arc(w - 76, 82, 22, 0, 7);
    g.fill();
    g.font = uiFont(62, 600);
    ["Chog Fight", "Moncock Fight", "Molandak Derby"].forEach((t, i) => {
      g.fillStyle = i % 2 ? "rgba(241,237,255,.1)" : "rgba(241,237,255,.18)";
      g.fillRect(48, 152 + i * 74, w - 96, 66);
      g.fillStyle = "#fff";
      g.fillText(t, 72, 187 + i * 74);
    });
  });

  // 21: a half-moon felt, the players along the curve (the bottom of the picture)
  at("felt21", (w, h) => {
    g.beginPath();
    g.ellipse(w / 2, 0, w / 2 - 2, h - 3, 0, 0, Math.PI);
    g.clip();
    const bg = g.createRadialGradient(w / 2, h * 0.2, 40, w / 2, h * 0.2, w * 0.55);
    bg.addColorStop(0, "#5a2bc0");
    bg.addColorStop(1, "#3b1689");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "#e8c77c";
    g.lineWidth = 5;
    g.beginPath();
    g.ellipse(w / 2, 0, w * 0.45, h * 0.88, 0, 0, Math.PI);
    g.stroke();
    g.fillStyle = "#f6dc95";
    g.textAlign = "center";
    g.textBaseline = "middle";
    // reads from the players' side: the letters are upright seen from the curve
    g.font = roman(120);
    g.fillText("21", w / 2, h * 0.3);
    g.font = uiFont(34, 600);
    g.fillText("Blackjack pays 3 to 2", w / 2, h * 0.5);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI * (0.18 + (0.64 * i) / 3);
      const x = w / 2 + Math.cos(a) * w * 0.35;
      const y = Math.sin(a) * h * 0.7;
      g.save();
      g.translate(x, y);
      g.rotate(a - Math.PI / 2);
      rr(g, -44, -58, 88, 116, 12);
      g.strokeStyle = "#e8c77c";
      g.lineWidth = 4;
      g.stroke();
      heart(g, 0, 0, 40, "rgba(255,142,228,.65)");
      g.restore();
    }
  });

  at("wheel", (w) => {
    const c = w / 2;
    const n = 37;
    g.translate(c, c);
    g.beginPath();
    g.arc(0, 0, c - 1, 0, 7);
    g.fillStyle = "#3a1a10";
    g.fill();
    for (let i = 0; i < n; i++) {
      const a0 = ((i - 0.5) / n) * Math.PI * 2;
      const a1 = ((i + 0.5) / n) * Math.PI * 2;
      g.beginPath();
      g.arc(0, 0, c * 0.95, a0, a1);
      g.arc(0, 0, c * 0.5, a1, a0, true);
      g.closePath();
      g.fillStyle = i === 0 ? "#1f8f5f" : i % 2 ? "#c4167f" : "#1c0b33";
      g.fill();
      g.strokeStyle = "#e8c77c";
      g.lineWidth = 2;
      g.stroke();
    }
    g.beginPath();
    g.arc(0, 0, c * 0.72, 0, 7);
    g.stroke();
    const hub = g.createRadialGradient(-20, -20, 5, 0, 0, c * 0.5);
    hub.addColorStop(0, "#8a4a22");
    hub.addColorStop(1, "#3c1a0e");
    g.beginPath();
    g.arc(0, 0, c * 0.5, 0, 7);
    g.fillStyle = hub;
    g.fill();
    g.strokeStyle = "#e8c77c";
    g.lineWidth = 6;
    g.stroke();
    heart(g, 0, 0, 90, "#e8c77c");
  });

  // the betting layout: 3 rows of 12 and the zero
  at("layout", (w, h) => {
    g.fillStyle = "#3b1689";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "#e8c77c";
    g.lineWidth = 3;
    g.textAlign = "center";
    g.textBaseline = "middle";
    const x0 = 58;
    const cw = (w - x0 - 16) / 12;
    const ch = 84;
    const y0 = 70;
    rr(g, 16, y0, x0 - 16, ch * 3, 8);
    g.fillStyle = "#1f8f5f";
    g.fill();
    g.stroke();
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 3; j++) {
        g.fillStyle = (i + j) % 2 ? "#c4167f" : "#1c0b33";
        g.fillRect(x0 + i * cw, y0 + j * ch, cw, ch);
        g.strokeRect(x0 + i * cw, y0 + j * ch, cw, ch);
        g.fillStyle = "#fff6e6";
        g.font = uiFont(24, 600);
        g.fillText(String(i * 3 + 3 - j), x0 + (i + 0.5) * cw, y0 + (j + 0.5) * ch);
      }
    const third = (cw * 12) / 3;
    for (let i = 0; i < 3; i++) {
      g.strokeRect(x0 + i * third, y0 + ch * 3, third, 62);
      g.fillStyle = "#f6dc95";
      g.fillText(["1 to 12", "13 to 24", "25 to 36"][i], x0 + (i + 0.5) * third, y0 + ch * 3 + 32);
    }
    heart(g, w / 2, h - 52, 46, "#e8c77c");
  });

  // the floor's middle: the house heart in brass and stone
  at("medallion", (w) => {
    const c = w / 2;
    g.translate(c, c);
    const ring = (r: number, col: string) => {
      g.beginPath();
      g.arc(0, 0, r, 0, 7);
      g.fillStyle = col;
      g.fill();
    };
    ring(c - 2, "#c9a052");
    ring(c - 12, "#2a1060");
    ring(c * 0.78, "#c9a052");
    ring(c * 0.76, "#d9cbe8");
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      g.beginPath();
      g.moveTo(Math.cos(a - 0.1) * c * 0.38, Math.sin(a - 0.1) * c * 0.38);
      g.lineTo(Math.cos(a) * c * (i % 2 ? 0.62 : 0.74), Math.sin(a) * c * (i % 2 ? 0.62 : 0.74));
      g.lineTo(Math.cos(a + 0.1) * c * 0.38, Math.sin(a + 0.1) * c * 0.38);
      g.fillStyle = i % 2 ? "#6e54ff" : "#4a1a9c";
      g.fill();
    }
    ring(c * 0.4, "#c9a052");
    ring(c * 0.38, "#2a1060");
    heart(g, 0, 4, c * 0.44, "#ff5cb8");
  });

  at("rug", (w) => {
    const c = w / 2;
    g.translate(c, c);
    const ring = (r: number, col: string) => {
      g.beginPath();
      g.arc(0, 0, c * r, 0, 7);
      g.fillStyle = col;
      g.fill();
    };
    ring(0.99, "#f1d9a6");
    ring(0.95, "#a3176d");
    ring(0.8, "#f1d9a6");
    ring(0.78, "#5a2bc0");
    ring(0.5, "#f1d9a6");
    ring(0.48, "#d9459c");
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.save();
      g.rotate(a);
      heart(g, 0, -c * 0.64, c * 0.17, i % 2 ? "#ffb1e0" : "#b8a8ff");
      heart(g, 0, -c * 0.875, c * 0.07, "#f1d9a6");
      g.restore();
    }
    drawSimpEyes(g, -c * 0.34, -c * 0.24, c * 0.68, c * 0.48);
  });

  at("halo", (w) => {
    const c = w / 2;
    const gr = g.createRadialGradient(c, c, 0, c, c, c);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.25, "rgba(255,255,255,.42)");
    gr.addColorStop(0.6, "rgba(255,255,255,.1)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, w, w);
  });
  at("shadow", (w) => {
    const c = w / 2;
    const gr = g.createRadialGradient(c, c, 0, c, c, c);
    gr.addColorStop(0, "rgba(6,2,16,.85)");
    gr.addColorStop(0.45, "rgba(6,2,16,.5)");
    gr.addColorStop(1, "rgba(6,2,16,0)");
    g.fillStyle = gr;
    g.fillRect(0, 0, w, w);
  });

  at("whiteboard", (w, h) => {
    g.fillStyle = "#f7f3ff";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#3b1689";
    g.font = calloutFont(40);
    g.textBaseline = "middle";
    g.fillText("To do", 28, 38);
    g.font = uiFont(26, 500);
    ["Polish the wheel", "Water the plants", "Feed Molandak", "New music"].forEach((t, i) => {
      const y = 82 + i * 42;
      g.strokeStyle = "#6e54ff";
      g.lineWidth = 3;
      g.strokeRect(30, y - 12, 24, 24);
      if (i < 2) {
        g.strokeStyle = "#e0218f";
        g.beginPath();
        g.moveTo(34, y);
        g.lineTo(41, y + 8);
        g.lineTo(56, y - 14);
        g.stroke();
      }
      g.fillStyle = "#2b1320";
      g.fillText(t, 70, y + 1);
    });
    // three sticky notes
    [["#ffd98a", 340, 40], ["#ffb1e0", 410, 92], ["#b9e9ff", 350, 150]].forEach(([c, x, y], i) => {
      g.save();
      g.translate(Number(x) + 34, Number(y) + 34);
      g.rotate((i - 1) * 0.07);
      g.fillStyle = String(c);
      g.fillRect(-34, -34, 68, 68);
      heart(g, 0, 0, 26, "rgba(43,19,32,.55)");
      g.restore();
    });
  });

  // the ring's mat
  at("mat", (w) => {
    const c = w / 2;
    g.translate(c, c);
    g.beginPath();
    g.arc(0, 0, c - 1, 0, 7);
    g.fillStyle = "#ece2ff";
    g.fill();
    g.lineWidth = 7;
    g.strokeStyle = "#6e54ff";
    g.beginPath();
    g.arc(0, 0, c * 0.84, 0, 7);
    g.stroke();
    heart(g, 0, 5, c * 1.05, "#ff3fae");
  });

  at("poster", (w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#ff5cb8");
    bg.addColorStop(1, "#5a2bc0");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    drawMon(g, "molandak", w / 2, h * 0.43, w * 0.8);
    g.fillStyle = "#fff";
    g.textAlign = "center";
    g.font = calloutFont(38);
    g.fillText("Hang in there", w / 2, h * 0.87);
  });
  drawStreetArt(g, at);
}

/** what the ATM offers: its two choices, as two big buttons */
function drawAtmScreen(g: G, w: number, h: number) {
  const bg = g.createLinearGradient(0, 0, w * 0.4, h);
  bg.addColorStop(0, "#160b48");
  bg.addColorStop(1, "#3d24a4");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  const glow = g.createRadialGradient(w * 0.8, 0, 0, w * 0.8, 0, w * 0.8);
  glow.addColorStop(0, "rgba(95,200,255,.32)");
  glow.addColorStop(1, "rgba(95,200,255,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, w, h);
  g.textBaseline = "middle";
  g.textAlign = "left";
  g.fillStyle = "#eafaff";
  fitFont(g, "What will it be?", w - 64, 40, calloutFont);
  g.fillText("What will it be?", 32, 46);

  const button = (y: number, name: string, note: string, from: string, to: string, ink: string) => {
    const x = 24;
    const bw = w - 48;
    const bh = 132;
    g.save();
    g.shadowColor = to;
    g.shadowBlur = 18;
    const f = g.createLinearGradient(x, y, x + bw, y + bh);
    f.addColorStop(0, from);
    f.addColorStop(1, to);
    rr(g, x, y, bw, bh, 26);
    g.fillStyle = f;
    g.fill();
    g.restore();
    // a lit upper edge, as on the site's own buttons
    rr(g, x + 3, y + 3, bw - 6, bh - 6, 23);
    g.strokeStyle = "rgba(255,255,255,.55)";
    g.lineWidth = 2.5;
    g.stroke();
    g.fillStyle = ink;
    fitFont(g, name, bw - 112, 46, calloutFont);
    g.fillText(name, x + 26, y + 51);
    g.globalAlpha = 0.82;
    fitFont(g, note, bw - 112, 27, (px) => uiFont(px, 600));
    g.fillText(note, x + 26, y + 95);
    g.globalAlpha = 1;
    g.beginPath();
    g.arc(x + bw - 48, y + bh / 2, 27, 0, Math.PI * 2);
    g.fillStyle = ink;
    g.fill();
    g.strokeStyle = from;
    g.lineWidth = 7;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.beginPath();
    g.moveTo(x + bw - 53, y + bh / 2 - 12);
    g.lineTo(x + bw - 41, y + bh / 2);
    g.lineTo(x + bw - 53, y + bh / 2 + 12);
    g.stroke();
  };
  button(82, "USDC / AUSD to MON", "Swap through Dirol", "#a6ecff", "#4fb4f5", "#120a3c");
  button(232, "Buy sPoints", "Pay in MON", "#ffb0e2", "#ff5cb8", "#2a0838");
}

/** lit rooms behind the windows over the road, the glass's own shine, and what grows in the planters */
function drawStreetArt(g: G, at: At) {
  const room = (w: number, h: number, top: string, mid: string, low: string) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, top);
    bg.addColorStop(0.42, mid);
    bg.addColorStop(1, low);
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
  };
  const pool = (x: number, y: number, r: number, color: string) => {
    const l = g.createRadialGradient(x, y, 0, x, y, r);
    l.addColorStop(0, color);
    l.addColorStop(1, "rgba(255,220,160,0)");
    g.fillStyle = l;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  /** the glass in front of it: one soft diagonal, the same on every pane */
  const shine = (w: number, h: number) => {
    const l = g.createLinearGradient(0, h, w, h * 0.35);
    l.addColorStop(0, "rgba(190,170,255,0)");
    l.addColorStop(0.42, "rgba(190,170,255,.05)");
    l.addColorStop(0.44, "rgba(215,200,255,.2)");
    l.addColorStop(0.66, "rgba(215,200,255,.13)");
    l.addColorStop(0.68, "rgba(190,170,255,.03)");
    l.addColorStop(1, "rgba(190,170,255,0)");
    g.fillStyle = l;
    g.fillRect(0, 0, w, h);
  };
  at("paneBlind", (w, h) => {
    room(w, h, "#ffe2ae", "#f7bd78", "#a85f3c");
    // a tall plant on the sill, dark against the room
    g.strokeStyle = g.fillStyle = "#5a3340";
    g.fillRect(w * 0.6, h - 26, 30, 26);
    g.lineWidth = 5;
    g.lineCap = "round";
    for (const [x, y] of [[-26, -58], [-12, -74], [4, -80], [20, -66], [30, -50]]) {
      g.beginPath();
      g.moveTo(w * 0.6 + 15, h - 26);
      g.quadraticCurveTo(w * 0.6 + 15 + x * 0.3, h - 26 + y * 0.8, w * 0.6 + 15 + x, h - 26 + y);
      g.stroke();
    }
    // the blind, a third of the way down
    const l = g.createLinearGradient(0, 0, 0, h * 0.36);
    l.addColorStop(0, "#fff0d2");
    l.addColorStop(1, "#ffe0ae");
    g.fillStyle = l;
    g.fillRect(0, 0, w, h * 0.36);
    g.fillStyle = "#b9835a";
    g.fillRect(0, h * 0.36, w, 5);
    shine(w, h);
  });
  at("paneCurtain", (w, h) => {
    room(w, h, "#f3b26c", "#ffcf8e", "#8f4a3c");
    pool(w / 2, h * 0.34, 74, "rgba(255,240,205,.95)");
    g.fillStyle = "#6b3a3c";
    g.fillRect(w / 2 - 1.5, 0, 3, h * 0.27);
    g.beginPath();
    g.moveTo(w / 2 - 20, h * 0.36);
    g.quadraticCurveTo(w / 2 - 16, h * 0.27, w / 2, h * 0.265);
    g.quadraticCurveTo(w / 2 + 16, h * 0.27, w / 2 + 20, h * 0.36);
    g.fill();
    for (const side of [0, 1])
      for (let i = 0; i < 4; i++) {
        const cw = w * 0.075;
        const x = side ? w - (i + 1) * cw : i * cw;
        const l = g.createLinearGradient(x, 0, x + cw, 0);
        l.addColorStop(0, "#8e3a55");
        l.addColorStop(0.5, "#c9627a");
        l.addColorStop(1, "#7a2f4b");
        g.fillStyle = l;
        g.fillRect(x, 0, cw + 0.6, h);
      }
    shine(w, h);
  });
  at("paneStudio", (w, h) => {
    room(w, h, "#e9e2ff", "#b3a2f2", "#4d3b96");
    // two rows of light running away across the ceiling
    g.fillStyle = "#ffffff";
    for (const [x0, x1] of [[0.12, 0.4], [0.88, 0.6]]) {
      g.beginPath();
      g.moveTo(w * x0 - 7, 6);
      g.lineTo(w * x0 + 7, 6);
      g.lineTo(w * x1 + 3, h * 0.24);
      g.lineTo(w * x1 - 3, h * 0.24);
      g.fill();
    }
    g.fillStyle = "#3a2c78";
    g.fillRect(0, h * 0.8, w, 6);
    rr(g, w * 0.2, h * 0.6, w * 0.38, h * 0.16, 4);
    g.fill();
    g.fillStyle = "#cfeeff";
    rr(g, w * 0.23, h * 0.615, w * 0.32, h * 0.13, 3);
    g.fill();
    g.fillStyle = "#3a2c78";
    g.fillRect(w * 0.375, h * 0.76, w * 0.03, h * 0.05);
    shine(w, h);
  });
  at("paneLamp", (w, h) => {
    room(w, h, "#b8704a", "#c98350", "#5b2f38");
    pool(w * 0.68, h * 0.46, 88, "rgba(255,228,170,.95)");
    g.fillStyle = "#fff1cf";
    g.beginPath();
    g.moveTo(w * 0.57, h * 0.5);
    g.lineTo(w * 0.62, h * 0.38);
    g.lineTo(w * 0.75, h * 0.38);
    g.lineTo(w * 0.8, h * 0.5);
    g.fill();
    g.fillStyle = "#4a2632";
    g.fillRect(w * 0.675, h * 0.5, 3, h * 0.5);
    g.fillStyle = "#4a2632";
    g.fillRect(w * 0.14, h * 0.32, w * 0.3, h * 0.2);
    g.fillStyle = "#e6b98a";
    g.fillRect(w * 0.17, h * 0.34, w * 0.24, h * 0.16);
    shine(w, h);
  });

  // added to what is behind the glass, so only its light counts: the evening sky, leaning across
  at("sheen", (w, h) => {
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, "rgba(255,255,255,.34)");
    sky.addColorStop(0.5, "rgba(255,255,255,.1)");
    sky.addColorStop(1, "rgba(255,255,255,.03)");
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    for (const [x, wide, a] of [[26, 34, 0.3], [70, 9, 0.22], [150, 48, 0.26], [212, 12, 0.2]]) {
      const l = g.createLinearGradient(0, 0, 0, h);
      l.addColorStop(0, `rgba(255,255,255,${a})`);
      l.addColorStop(1, "rgba(255,255,255,.02)");
      g.fillStyle = l;
      g.beginPath();
      g.moveTo(x + 30, 0);
      g.lineTo(x + 30 + wide, 0);
      g.lineTo(x + wide - 14, h);
      g.lineTo(x - 14, h);
      g.fill();
    }
  });

  // a handful of leaves, and a spray of blossom: cut out, and hung in dozens
  let r = 0.317;
  const rnd = () => (r = (r * 16.807 + 0.317) % 1);
  const spray = (n: number, one: (i: number) => void, w: number, h: number, reach: number) => {
    for (let i = 0; i < n; i++) {
      const a = i * 2.39996;
      const d = Math.sqrt((n - i) / n) * reach;
      g.save();
      g.translate(w / 2 + Math.cos(a) * d, h / 2 + Math.sin(a) * d);
      g.rotate(a + (rnd() - 0.5) * 0.9);
      one(i);
      g.restore();
    }
  };
  const leaves = (dark: string, light: string) => (w: number, h: number) =>
    spray(26, (i) => {
      const l = 14 + rnd() * 5;
      g.fillStyle = i % 3 ? dark : light;
      g.beginPath();
      g.moveTo(-l * 0.4, 0);
      g.quadraticCurveTo(l * 0.2, -l * 0.52, l, 0);
      g.quadraticCurveTo(l * 0.2, l * 0.52, -l * 0.4, 0);
      g.fill();
      g.fillStyle = "rgba(255,255,255,.2)";
      g.beginPath();
      g.moveTo(-l * 0.3, 0);
      g.quadraticCurveTo(l * 0.2, -l * 0.46, l * 0.94, 0);
      g.fill();
    }, w, h, 28);
  const bloom = (dark: string, light: string) => (w: number, h: number) =>
    spray(19, (i) => {
      const s = 7.5 + rnd() * 3;
      for (let k = 0; k < 5; k++) {
        g.fillStyle = (i + k) % 3 ? light : dark;
        g.beginPath();
        g.ellipse(Math.cos(k * 1.2566) * s * 0.62, Math.sin(k * 1.2566) * s * 0.62, s * 0.56, s * 0.44, k * 1.2566, 0, 7);
        g.fill();
      }
      g.fillStyle = "#ffe6a8";
      g.beginPath();
      g.arc(0, 0, s * 0.22, 0, 7);
      g.fill();
    }, w, h, 31);
  at("leafA", leaves("#2f8a5c", "#5cb878"));
  at("leafB", leaves("#267a58", "#48a56c"));
  at("bloomA", bloom("#f58ac4", "#ffc4e2"));
  at("bloomB", bloom("#e86cb4", "#ffaad6"));
}

/* ── the ecosystem board ─────────────────────────────────────────────────────────────── */

const BOARD_W = 1536;
const BOARD_H = 768;
/** how long a slide stays before the other one comes, in seconds */
const SLIDE_S = 9;
/** the header's share of the board's height, and its margins (of the width): the hit test uses them too */
export const BOARD_HEAD = 0.17;
export const BOARD_PAD = 0.018;
/** point on the board (0-1 from the left, 0-1 from the top) → which app of the slide that's up, or -1 */
export function boardCell(u: number, v: number): number {
  const c = Math.floor(((u - BOARD_PAD) / (1 - BOARD_PAD * 2)) * BOARD_COLS);
  const r = Math.floor(((v - BOARD_HEAD) / (1 - BOARD_HEAD - BOARD_PAD * 2)) * BOARD_ROWS);
  if (c < 0 || c >= BOARD_COLS || r < 0 || r >= BOARD_ROWS || u < BOARD_PAD || v < BOARD_HEAD) return -1;
  const i = tour.get().slide * BOARD_PAGE + r * BOARD_COLS + c;
  return i < ECOSYSTEM.length ? i : -1;
}
function drawBoard(g: G, hover: number, pic: (id: string) => HTMLImageElement | undefined) {
  const W = BOARD_W;
  const H = BOARD_H;
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#1d0a4a");
  bg.addColorStop(1, "#2a0f66");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  const px = BOARD_PAD * W;
  const top = BOARD_HEAD * H;
  g.textBaseline = "middle";
  g.textAlign = "left";
  g.fillStyle = "#f7efdd";
  g.font = bodoni(78, 600);
  g.fillText("Built on Monad", px + 12, top * 0.53);
  const mark = 66;
  drawMonadGlyph(g, W - px - mark - 14, (top - mark) / 2 + 2, mark, mark);
  // which of the two slides, and that a tap up here turns it
  const slide = tour.get().slide;
  g.textAlign = "right";
  g.font = calloutFont(40);
  g.fillStyle = "#f6dc95";
  g.fillText(`${slide + 1} of ${BOARD_SLIDES}  ›`, W - px - mark - 52, top * 0.55);
  const cw = (W - px * 2) / BOARD_COLS;
  const ch = (H - top - px * 2 * (H / W)) / BOARD_ROWS;
  ECOSYSTEM.slice(slide * BOARD_PAGE, (slide + 1) * BOARD_PAGE).forEach((a, k) => {
    const i = slide * BOARD_PAGE + k;
    const x = px + (k % BOARD_COLS) * cw;
    const y = top + Math.floor(k / BOARD_COLS) * ch;
    const on = i === hover;
    const ink = i % 3 === 0 ? "#4a2fd0" : i % 3 === 1 ? "#2b1320" : "#a3176d";
    rr(g, x + 7, y + 7, cw - 14, ch - 14, 18);
    g.fillStyle = on ? "#f6dc95" : "#efe8ff";
    g.fill();
    // the logo over the name; until one has come, or if none does, the name stands alone
    const logo = a.img ? pic(a.img) : undefined;
    if (logo) {
      const d = 72;
      g.save();
      rr(g, x + cw / 2 - d / 2, y + 17, d, d, 18);
      g.fillStyle = "#fff";
      g.fill();
      g.clip();
      const k = Math.min(d / logo.naturalWidth, d / logo.naturalHeight);
      g.drawImage(logo, x + cw / 2 - (logo.naturalWidth * k) / 2, y + 17 + d / 2 - (logo.naturalHeight * k) / 2, logo.naturalWidth * k, logo.naturalHeight * k);
      g.restore();
    } else {
      g.fillStyle = on ? "#2b1320" : ink;
      g.fillRect(x + cw / 2 - 26, y + 24, 52, 6);
    }
    g.fillStyle = on ? "#2b1320" : ink;
    g.textAlign = "center";
    const name = a.short ?? a.name;
    fitFont(g, name, cw - 32, logo ? 48 : 56, (s) => calloutFont(s));
    g.fillText(name, x + cw / 2, y + (logo ? 118 : ch * 0.45));
    g.fillStyle = "#4a3a66";
    g.font = uiFont(logo ? 19 : 21, 600);
    wrap(g, a.what.replace(/\.$/, ""), cw - 32).slice(0, 2).forEach((t, n) => g.fillText(t, x + cw / 2, y + (logo ? 150 + n * 23 : ch * 0.67 + n * 27)));
  });
}
function wrap(g: G, text: string, w: number): string[] {
  const lines = [""];
  for (const word of text.split(" ")) {
    const next = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
    if (g.measureText(next).width <= w || !lines[lines.length - 1]) lines[lines.length - 1] = next;
    else lines.push(word);
  }
  return lines;
}

/* ── the NFT wall ────────────────────────────────────────────────────────────────────── */

const CELL = 256;
const LABEL = 56;
const G_ROWS = Math.ceil(GALLERY.length / GALLERY_COLS);
export function galleryUv(i: number): UvRect {
  const c = i % GALLERY_COLS;
  const r = Math.floor(i / GALLERY_COLS);
  const W = CELL * GALLERY_COLS;
  const H = (CELL + LABEL) * G_ROWS;
  return [(c * CELL + 1) / W, 1 - ((r + 1) * (CELL + LABEL) - 1) / H, ((c + 1) * CELL - 1) / W, 1 - (r * (CELL + LABEL) + 1) / H];
}
/** picture height over width, label included */
export const GALLERY_ASPECT = (CELL + LABEL) / CELL;
function drawFrame(g: G, i: number, img: HTMLImageElement | null) {
  const x = (i % GALLERY_COLS) * CELL;
  const y = Math.floor(i / GALLERY_COLS) * (CELL + LABEL);
  const t = GALLERY[i];
  if (img) cover(g, img, x, y, CELL, CELL);
  else {
    const bg = g.createLinearGradient(x, y, x + CELL, y + CELL);
    bg.addColorStop(0, i % 2 ? "#6e54ff" : "#d9459c");
    bg.addColorStop(1, i % 2 ? "#2c0e6b" : "#4a1a9c");
    g.fillStyle = bg;
    g.fillRect(x, y, CELL, CELL);
    g.fillStyle = "#f7efdd";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = bodoni(120, 600, true);
    g.fillText(initials(t.name), x + CELL / 2, y + CELL / 2 + 6);
  }
  g.fillStyle = "#f7efdd";
  g.fillRect(x, y + CELL, CELL, LABEL);
  g.fillStyle = "#2b1320";
  g.textAlign = "center";
  g.textBaseline = "middle";
  fitFont(g, t.name, CELL - 24, 34, (s) => calloutFont(s));
  g.fillText(t.name, x + CELL / 2, y + CELL + LABEL / 2 + 2);
}
function cover(g: G, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / k;
  const sh = h / k;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}
const initials = (name: string) =>
  name
    .replace(/^@|^The /, "")
    .split(/[\s_]+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

/* ── the museum's cards ──────────────────────────────────────────────────────────────── */

const CARD_W = 256;
const CARD_H = 412;
export const CARD_ASPECT = CARD_H / CARD_W;
export const CARD_COLS = 4;
export const CARD_ROWS = 2;
/** where the card stands in Monad's square picture of it (it is drawn on a pedestal, in a violet hall) */
const CARD_CROP = { x: 0.255, y: 0.085, w: 0.49, h: 0.78 };
function drawCard(g: G, i: number, img: HTMLImageElement | null) {
  const x = (i % CARD_COLS) * CARD_W;
  const y = Math.floor(i / CARD_COLS) * CARD_H;
  g.save();
  g.beginPath();
  g.rect(x, y, CARD_W, CARD_H);
  g.clip();
  if (img) {
    const s = img.naturalWidth;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, CARD_CROP.x * s, CARD_CROP.y * s, CARD_CROP.w * s, CARD_CROP.h * s, x, y, CARD_W, CARD_H);
  } else {
    // our own stand-in: a number on violet, nothing of theirs
    const bg = g.createLinearGradient(x, y, x + CARD_W, y + CARD_H);
    bg.addColorStop(0, "#8b76ff");
    bg.addColorStop(0.55, "#4a2fd0");
    bg.addColorStop(1, "#2c0e6b");
    g.fillStyle = bg;
    g.fillRect(x, y, CARD_W, CARD_H);
    g.strokeStyle = "rgba(255,255,255,.5)";
    g.lineWidth = 3;
    rr(g, x + 14, y + 14, CARD_W - 28, CARD_H - 28, 16);
    g.stroke();
    g.fillStyle = "#f7f3ff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = bodoni(130, 600);
    g.fillText(String(i + 1), x + CARD_W / 2, y + CARD_H * 0.46);
    g.font = uiFont(26, 600);
    g.fillText("Monad Card", x + CARD_W / 2, y + CARD_H * 0.72);
  }
  g.restore();
}

/* ── faces ───────────────────────────────────────────────────────────────────────────── */

const FACE = 384;
export const FACE_COLS = 4;
export const FACE_ROWS = 3;
/** cells 0-3 the founders, then the crew's drawn faces (awake), the dealers', and the sleepers' */
export const FACE_CELL = { founders: 0, crew: 4, asleep: 10 } as const;
function drawFounderFace(g: G, i: number, img: HTMLImageElement | null) {
  const x = (i % FACE_COLS) * FACE;
  const y = Math.floor(i / FACE_COLS) * FACE;
  if (img) return cover(g, img, x, y, FACE, FACE);
  // no picture (yet): a mask of the house's own, their initials on its heart
  const [a, b, c] = ([["#ff7cc8", "#d81884", "#7a0a55"], ["#ff7cc8", "#d81884", "#7a0a55"], ["#ffc36b", "#e0801f", "#7d3510"], ["#7fdcff", "#2c8fd6", "#123f86"]] as const)[i % 4];
  g.save();
  g.translate(x + FACE / 2, y + FACE / 2);
  g.scale(FACE / 256, FACE / 256);
  g.beginPath();
  g.rect(-128, -128, 256, 256);
  g.clip();
  const bg = g.createRadialGradient(0, -14, 10, 0, 0, 176);
  bg.addColorStop(0, a);
  bg.addColorStop(0.5, b);
  bg.addColorStop(1, c);
  g.fillStyle = bg;
  g.fillRect(-128, -128, 256, 256);
  // rays, as on a marquee
  g.fillStyle = "rgba(255,226,160,.2)";
  for (let k = 0; k < 16; k++) {
    const t = ((k + 0.5) / 16) * Math.PI * 2;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(Math.cos(t - 0.1) * 200, Math.sin(t - 0.1) * 200);
    g.lineTo(Math.cos(t + 0.1) * 200, Math.sin(t + 0.1) * 200);
    g.fill();
  }
  // a gold line inside the edge, set with bulbs
  rr(g, -108, -108, 216, 216, 62);
  g.lineWidth = 9;
  g.strokeStyle = "rgba(70,4,50,.4)";
  g.stroke();
  g.lineWidth = 5;
  g.strokeStyle = "#ffd27a";
  g.stroke();
  const bulb = (px: number, py: number) => {
    const glow = g.createRadialGradient(px, py, 1, px, py, 13);
    glow.addColorStop(0, "rgba(255,244,214,.95)");
    glow.addColorStop(0.4, "rgba(255,226,150,.55)");
    glow.addColorStop(1, "rgba(255,210,122,0)");
    g.fillStyle = glow;
    g.fillRect(px - 13, py - 13, 26, 26);
    g.fillStyle = "#fffaf0";
    g.beginPath();
    g.arc(px, py, 4.6, 0, 7);
    g.fill();
  };
  for (const s of [-1, 1]) for (const t of [-46, -15.5, 15.5, 46]) {
    bulb(s * 108, t);
    bulb(t, s * 108);
  }
  for (const s of [-1, 1]) for (const q of [-1, 1]) bulb(s * 89.5, q * 89.5);
  // the heart, cream on gold
  g.shadowColor = "rgba(60,0,44,.55)";
  g.shadowBlur = 16 * (FACE / 256);
  g.shadowOffsetY = 5 * (FACE / 256);
  heart(g, 0, 5, 178, "#ffd27a");
  g.shadowColor = "transparent";
  g.shadowBlur = g.shadowOffsetY = 0;
  heart(g, 0, 4, 160, "#fff4e4");
  g.fillStyle = c;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.font = calloutFont(78);
  g.fillText(initials(FOUNDERS[i]?.name ?? "S"), 0, -4);
  g.restore();
}
/** the founder whose head is modelled instead of worn as a mask (figure.ts) */
export const modelled = (handle = "") => handle.toLowerCase() === "cryptodurgesh";
/** the word on the badge of his hat, stretched up the cell so the wide badge squeezes it back */
function drawBadge(g: G, i: number) {
  const x = (i % FACE_COLS) * FACE;
  const y = Math.floor(i / FACE_COLS) * FACE;
  g.save();
  g.beginPath();
  g.rect(x, y, FACE, FACE);
  g.clip();
  g.fillStyle = "#fffaf0";
  g.fillRect(x, y, FACE, FACE);
  g.translate(x + FACE / 2, y + FACE / 2);
  g.scale(1, 2.3);
  g.fillStyle = "#2a1068";
  g.textAlign = "center";
  g.textBaseline = "middle";
  fitFont(g, "GROWTH", FACE * 0.82, 96, calloutFont);
  g.fillText("GROWTH", 0, 4);
  g.restore();
}
const SKIN = ["#f3c9a5", "#b97a56", "#e8b48c", "#8a5a3e", "#f7d9c0", "#cf966b"] as const;
export const skinOf = (i: number) => SKIN[i % SKIN.length];
function drawCrewFace(g: G, cell: number, i: number, asleep: boolean) {
  const x = (cell % FACE_COLS) * FACE;
  const y = Math.floor(cell / FACE_COLS) * FACE;
  g.save();
  g.translate(x + FACE / 2, y + FACE / 2);
  g.scale(FACE / 256, FACE / 256);
  g.beginPath();
  g.rect(-128, -128, 256, 256);
  g.clip();
  // white: the head's own colour is multiplied in, so any face fits any skin
  g.fillStyle = "#fff";
  g.fillRect(-128, -128, 256, 256);
  const blush = (sx: number) => {
    const gr = g.createRadialGradient(sx * 62, 26, 2, sx * 62, 26, 26);
    gr.addColorStop(0, "rgba(255,96,140,.5)");
    gr.addColorStop(1, "rgba(255,96,140,0)");
    g.fillStyle = gr;
    g.fillRect(sx * 62 - 26, 0, 52, 52);
  };
  blush(-1);
  blush(1);
  g.lineCap = "round";
  g.strokeStyle = "#2b1320";
  g.fillStyle = "#2b1320";
  for (const s of [-1, 1]) {
    if (asleep) {
      g.lineWidth = 8;
      g.beginPath();
      g.arc(s * 40, -10, 17, 0.25, Math.PI - 0.25);
      g.stroke();
    } else {
      g.fillStyle = "#2b1320";
      g.beginPath();
      g.ellipse(s * 40, -8, 13, 18, 0, 0, 7);
      g.fill();
      g.fillStyle = "#fff";
      g.beginPath();
      g.arc(s * 40 + 5, -15, 5.5, 0, 7);
      g.fill();
    }
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(s * 26, -44 - (i % 3) * 3);
    g.quadraticCurveTo(s * 40, -54 - (i % 2) * 4, s * 56, -42);
    g.stroke();
  }
  g.lineWidth = 7;
  g.beginPath();
  if (asleep) g.ellipse(0, 42, 9, 11, 0, 0, 7);
  else if (i % 3 === 1) {
    g.moveTo(-20, 36);
    g.quadraticCurveTo(4, 52, 24, 32);
  } else g.arc(0, 26, 24, 0.35, Math.PI - 0.35);
  g.stroke();
  g.restore();
}

/* ── monitors ─────────────────────────────────────────────────────── */

/** four screens on one canvas: the home page, the slot's code, the points chart, a sleeping one */
function drawMonitors(g: G) {
  const W = 512;
  const H = 320;
  const at = (i: number, fn: () => void) => {
    g.save();
    g.translate((i % 2) * W, Math.floor(i / 2) * H);
    g.beginPath();
    g.rect(0, 0, W, H);
    g.clip();
    fn();
    g.restore();
  };
  at(0, () => {
    const bg = g.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#2c0e6b");
    bg.addColorStop(1, "#5b1a8f");
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    g.fillStyle = "rgba(18,5,47,.7)";
    g.fillRect(0, 0, W, 34);
    heart(g, 22, 17, 18, "#ff3fae");
    g.fillStyle = "#fff";
    g.textBaseline = "middle";
    g.font = calloutFont(20);
    g.fillText("Simp Cult", 38, 18);
    g.font = calloutFont(62);
    g.fillText("Simp Cult", 28, 104);
    g.fillStyle = "#d9cff5";
    g.font = uiFont(20, 500);
    g.fillText("The casino on Monad", 30, 150);
    rr(g, 28, 186, 150, 44, 22);
    g.fillStyle = "#ff3fae";
    g.fill();
    g.fillStyle = "#fff";
    g.font = uiFont(20, 700);
    g.fillText("Play", 80, 209);
    drawMon(g, "chog", 400, 150, 190);
    for (let i = 0; i < 4; i++) {
      rr(g, 28 + i * 118, 262, 104, 40, 8);
      g.fillStyle = "rgba(241,237,255,.18)";
      g.fill();
    }
  });
  at(1, () => {
    g.fillStyle = "#150a30";
    g.fillRect(0, 0, W, H);
    const cols = ["#ff8ee4", "#85e6ff", "#f6dc95", "#b8aae6", "#7fe0b0"];
    for (let l = 0; l < 15; l++) {
      let x = 22 + ((l * 7) % 4) * 18;
      for (let k = 0; k < 2 + ((l * 5) % 4); k++) {
        const w = 24 + ((l * 31 + k * 47) % 90);
        g.fillStyle = cols[(l + k * 2) % cols.length];
        g.globalAlpha = 0.85;
        rr(g, x, 18 + l * 20, w, 8, 4);
        g.fill();
        x += w + 10;
      }
    }
    g.globalAlpha = 1;
  });
  at(2, () => {
    g.fillStyle = "#f1edff";
    g.fillRect(0, 0, W, H);
    g.fillStyle = "#2c0e6b";
    g.textBaseline = "middle";
    g.font = calloutFont(30);
    g.fillText("Rounds this week", 28, 38);
    for (let i = 0; i < 7; i++) {
      const h = 60 + ((i * 53) % 130);
      rr(g, 32 + i * 66, 292 - h, 46, h, 8);
      g.fillStyle = i === 6 ? "#ff3fae" : "#6e54ff";
      g.fill();
    }
  });
  at(3, () => {
    g.fillStyle = "#0b0520";
    g.fillRect(0, 0, W, H);
    heart(g, W / 2, H / 2, 64, "#5a2b8f");
  });
}

export const monitorUv = (i: number): UvRect => {
  const c = i % 2;
  const r = Math.floor(i / 2) % 2;
  return [c / 2 + 0.002, 1 - (r + 1) / 2 + 0.003, (c + 1) / 2 - 0.002, 1 - r / 2 - 0.003];
};

/* ── the floor ───────────────────────────────────────────────────────────────────────── */

/** two by two marble tiles with a brass line between them; it repeats */
function drawTiles(g: G, w: number) {
  const t = w / 2;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 4; i++) {
    const x = (i % 2) * t;
    const y = Math.floor(i / 2) * t;
    const dark = (i % 2) + Math.floor(i / 2) === 1;
    g.save();
    g.beginPath();
    g.rect(x, y, t, t);
    g.clip();
    g.fillStyle = dark ? "#3a2170" : "#8f78c4";
    g.fillRect(x, y, t, t);
    // veins
    for (let k = 0; k < 9; k++) {
      g.strokeStyle = dark ? "rgba(170,140,255,.16)" : "rgba(255,240,255,.28)";
      g.lineWidth = 1 + rnd() * 4;
      g.beginPath();
      let vx = x + rnd() * t;
      let vy = y - 10;
      g.moveTo(vx, vy);
      while (vy < y + t + 10) {
        vx += (rnd() - 0.45) * 60;
        vy += 18 + rnd() * 26;
        g.lineTo(vx, vy);
      }
      g.stroke();
    }
    g.restore();
  }
  g.strokeStyle = "#d9b062";
  g.lineWidth = w * 0.009;
  for (const p of [0, t, w]) {
    g.beginPath();
    g.moveTo(p, 0);
    g.lineTo(p, w);
    g.moveTo(0, p);
    g.lineTo(w, p);
    g.stroke();
  }
}

/* ── the lot ─────────────────────────────────────────────────────────────────────────── */

export type Textures = ReturnType<typeof makeTextures>;

export function makeTextures(aniso: number) {
  let dead = false;
  const [signC, signG] = canvas(SIZE, SIZE);
  const [boardC, boardG] = canvas(BOARD_W, BOARD_H);
  const [galC, galG] = canvas(CELL * GALLERY_COLS, (CELL + LABEL) * G_ROWS);
  const [cardC, cardG] = canvas(CARD_W * CARD_COLS, CARD_H * CARD_ROWS);
  const [faceC, faceG] = canvas(FACE * FACE_COLS, FACE * FACE_ROWS);
  const [monC, monG] = canvas(1024, 640);
  const [scrC, scrG] = canvas(...screenSize());
  const [tileC, tileG] = canvas(512, 512);
  const [emoC, emoG] = canvas(128 * 4, 128 * 4);
  const [artC, artG] = canvas(ART_SIZE, ART_SIZE);

  const tex = {
    signs: texture(signC, aniso),
    board: texture(boardC, aniso),
    gallery: texture(galC, aniso),
    cards: texture(cardC, aniso),
    faces: texture(faceC, 4),
    monitors: texture(monC, 4),
    screen: texture(scrC, aniso),
    tiles: texture(tileC, aniso),
    emoji: texture(emoC, 1),
    art: texture(artC, aniso),
  };
  tex.tiles.wrapS = tex.tiles.wrapT = RepeatWrapping;

  const pics = new Map<string, HTMLImageElement>();
  let boardHover = -1;
  let slide: [Slide, number, number] = [{ kicker: "Simp Cult", title: "The big screen is warming up" }, 0, 1];

  const signs = () => (drawSigns(signG), (tex.signs.needsUpdate = true));
  const board = () => (drawBoard(boardG, boardHover, (id) => pics.get(id)), (tex.board.needsUpdate = true));
  const frames = () => {
    GALLERY.forEach((t, i) => drawFrame(galG, i, pics.get(t.img ?? "") ?? null));
    tex.gallery.needsUpdate = true;
  };
  const cards = () => {
    MUSEUM_CARDS.forEach((t, i) => drawCard(cardG, i, pics.get(t.img ?? "") ?? null));
    tex.cards.needsUpdate = true;
  };
  const faces = () => {
    for (let i = 0; i < 4; i++)
      if (modelled(FOUNDERS[i]?.handle)) drawBadge(faceG, i);
      else drawFounderFace(faceG, i, pics.get(FOUNDERS[i]?.img ?? "") ?? null);
    for (let i = 0; i < 6; i++) drawCrewFace(faceG, FACE_CELL.crew + i, i, false);
    for (let i = 0; i < 2; i++) drawCrewFace(faceG, FACE_CELL.asleep + i, i, true);
    tex.faces.needsUpdate = true;
  };
  const monitors = () => (drawMonitors(monG), (tex.monitors.needsUpdate = true));
  const art = () => (drawArt(artG, (id) => pics.get(id) ?? null, (px) => bodoni(px, 600, true)), (tex.art.needsUpdate = true));
  const screen = () => (drawSlide(scrG, ...slide), (tex.screen.needsUpdate = true));
  let shown = tour.get().slide;
  let held = 0;
  const unsub = tour.subscribe(() => {
    if (tour.get().slide === shown) return;
    shown = tour.get().slide;
    held = 0;
    board();
    if (logosWanted) logos();
  });
  const all = () => {
    if (dead) return;
    signs();
    board();
    frames();
    cards();
    faces();
    monitors();
    screen();
    art();
  };
  drawTiles(tileG, 512);
  emoG.textAlign = "center";
  emoG.textBaseline = "middle";
  emoG.font = '92px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
  (Object.keys(EMOJI) as Emoji[]).forEach((k, i) => emoG.fillText(EMOJI[k], 64 + (i % 4) * 128, 70 + Math.floor(i / 4) * 128));

  all();
  // the lettering and the mascots arrive a moment later: letter everything again, once for each
  const off = onFaces(all);
  void Promise.all([loadSignFont(), monArtReady(6000)]).then(() => {
    if (dead) return;
    signs();
    monitors();
    board();
    frames();
    cards();
    art();
  });

  const load = (id: string | undefined, done: () => void, after?: () => void) => {
    if (!id || pics.has(id)) return after?.();
    const img = new Image();
    img.decoding = "async";
    img.src = pictureSrc(id);
    img.decode().then(
      () => {
        if (dead) return;
        pics.set(id, img);
        done();
      },
      () => {}, // the drawn one stays
    ).finally(after);
  };

  // the apps' logos: only the slide that's up, a few at a time, and the board lettered again in batches
  let logosWanted = false;
  let flying = 0;
  let repaint = 0;
  const queue: string[] = [];
  const asked = new Set<string>();
  const soon = () => {
    repaint ||= window.setTimeout(() => {
      repaint = 0;
      if (!dead) board();
    }, 200);
  };
  const pump = () => {
    while (!dead && flying < 3 && queue.length) {
      flying++;
      load(queue.shift(), soon, () => {
        flying--;
        pump();
      });
    }
  };
  function logos() {
    logosWanted = true;
    const from = tour.get().slide * BOARD_PAGE;
    for (const { img } of ECOSYSTEM.slice(from, from + BOARD_PAGE))
      if (img && !asked.has(img)) {
        asked.add(img);
        queue.push(img);
      }
    pump();
  }

  return {
    ...tex,
    /** fetch a room's pictures; each is painted in when it arrives */
    want: {
      founders: () => FOUNDERS.forEach((f) => modelled(f.handle) || load(f.img, faces)),
      gallery: () => GALLERY.forEach((t) => load(t.img, () => (frames(), art()))),
      cards: () => MUSEUM_CARDS.forEach((t) => load(t.img, cards)),
      board: logos,
    },
    /** the board turns itself over now and then, never under a pointer */
    tick(dt: number) {
      held = boardHover < 0 ? held + dt : 0;
      if (held > SLIDE_S) turnBoard();
    },
    hoverBoard(i: number) {
      if (i === boardHover) return;
      boardHover = i;
      board();
    },
    show(s: Slide, i: number, n: number) {
      slide = [s, i, n];
      screen();
    },
    dispose() {
      dead = true;
      off();
      unsub();
      for (const t of Object.values(tex)) t.dispose();
      for (const c of [signC, boardC, galC, cardC, faceC, monC, scrC, tileC, emoC, artC]) c.width = c.height = 0;
    },
  };
}

/** a cell of the 4 × 4 emoji sheet */
export const EMOJI_COLS = 4;
export const emojiCell = (k: Emoji) => Object.keys(EMOJI).indexOf(k);
