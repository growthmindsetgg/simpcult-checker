/**
 * Chog Fight's fight-night venue for the ring walks: the big screen over the entrance tunnel (the
 * fighters' names and colours, the match-up), the tunnel's portal and the ring steps, LED trim,
 * sweeping beams and pyro. Everything is driven by chog/entrance.ts's PreFrame, a pure function
 * of the time to the bell, so it is the same for every viewer at the same moment.
 *
 * Cheap: the steel (portal, screen bezel, steps, tunnel walls) is one merged mesh, the LED trim
 * another, the screen one plane; the beams are one instanced draw and the pyro one point cloud,
 * both hidden when off. The layout comes from entrance.ts (AISLE, STEPS) so the set's aisle cut,
 * the walk and the venue agree.
 */
import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Points,
  Quaternion,
  SRGBColorSpace,
  ShaderMaterial,
  Vector3,
  type Material,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { onCalloutFont } from "../../../../../lib/brand/marks";
import { brassText, plainText } from "../fight/overlay";
import { CORNER } from "../looks";
import { AISLE, FLOOR_Y, STEPS, type PreFrame } from "./entrance";
import { envLevel, hdr } from "./materials";
import { rng } from "./textures";
import type { ShowLights } from "./v3";

const merge = (parts: BufferGeometry[]) => {
  const m = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
  parts.forEach((p) => p.dispose());
  if (!m) throw new Error("venue merge failed");
  return m;
};

export type BoardInfo = { names: [string, string]; colors: [string, string]; odds: [number | null, number | null] };

const oddsText = (m: number | null) => (m && Number.isFinite(m) ? `×${m.toFixed(2)}` : "");

/** the brass type size (at most `max`) at which `text` measures no wider than `room` px */
function brassFit(c: CanvasRenderingContext2D, text: string, room: number, max: number) {
  c.save();
  c.globalAlpha = 0;
  brassText(c, text, 0, 0, 100); // sets the brass font at 100px (drawn invisibly) so it can be measured
  const wide = c.measureText(text).width;
  c.restore();
  return wide > 0 ? Math.min(max, (100 * room) / wide) : max;
}

/** the big screen's picture (1024 × 512): the idle logo, the sting, a fighter's card, the match-up */
function drawBoard(c: CanvasRenderingContext2D, w: number, h: number, mode: PreFrame["board"]["mode"], who: number, info: BoardInfo) {
  c.clearRect(0, 0, w, h);
  const bg = (top: string, bottom: string) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  };
  if (mode === "fighter" && who >= 0) {
    const col = info.colors[who];
    bg("#12040f", "#04010a");
    // the fighter's colour washing up from the bottom, the corner's band across the top
    const g = c.createRadialGradient(w / 2, h * 1.1, h * 0.1, w / 2, h * 1.1, h * 1.1);
    g.addColorStop(0, col);
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.globalAlpha = 0.75;
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.globalAlpha = 1;
    c.fillStyle = CORNER[who];
    c.fillRect(0, 0, w, h * 0.17);
    plainText(c, who === 0 ? "RED CORNER" : "BLUE CORNER", w / 2, h * 0.09, h * 0.09, "#ffffff", 900, 0);
    const name = info.names[who].toUpperCase();
    brassText(c, name, w / 2, h * 0.5, brassFit(c, name, w * 0.88, h * 0.3));
    const o = oddsText(info.odds[who]);
    if (o) plainText(c, `PAYS ${o}`, w / 2, h * 0.8, h * 0.1, "#ffe6f4", 800, 0.12);
  } else if (mode === "vs") {
    bg("#0b0310", "#050108");
    for (const s of [0, 1] as const) {
      const g = c.createLinearGradient(s ? w : 0, 0, w / 2, 0);
      g.addColorStop(0, CORNER[s]);
      g.addColorStop(1, "rgba(0,0,0,0)");
      c.globalAlpha = 0.55;
      c.fillStyle = g;
      c.fillRect(s ? w / 2 : 0, 0, w / 2, h);
      c.globalAlpha = 1;
      const name = info.names[s].toUpperCase();
      // each name keeps to its own half, clear of the VS in the middle
      const x = s ? w * 0.77 : w * 0.23;
      brassText(c, name, x, h * 0.46, brassFit(c, name, w * 0.36, h * 0.17));
      const o = oddsText(info.odds[s]);
      if (o) plainText(c, o, x, h * 0.68, h * 0.09, "#ffe6f4", 800, 0.12);
    }
    plainText(c, "VS", w / 2, h * 0.5, h * 0.24, "#ffffff", 900, 0.16);
    plainText(c, "TONIGHT'S MAIN EVENT", w / 2, h * 0.12, h * 0.07, "#ffd27a", 800, 0);
  } else if (mode === "sting") {
    bg("#2a0526", "#08020c");
    plainText(c, "IT'S", w / 2, h * 0.24, h * 0.12, "#ffd6ef", 900, 0.1);
    brassText(c, "FIGHT NIGHT", w / 2, h * 0.52, h * 0.27);
    plainText(c, `${info.names[0]}  ·  ${info.names[1]}`.toUpperCase(), w / 2, h * 0.8, h * 0.075, "#f6d9ff", 800, 0.1);
  } else {
    bg("#1a0618", "#070209");
    brassText(c, "CHOG FIGHT", w / 2, h * 0.38, h * 0.22);
    plainText(c, `${info.names[0]}  vs  ${info.names[1]}`.toUpperCase(), w / 2, h * 0.66, h * 0.08, "#f6d9ff", 800, 0.1);
    plainText(c, "LIVE · FIGHT NIGHT", w / 2, h * 0.84, h * 0.06, "#ff8cd0", 800, 0);
  }
  // the LED wall's scanlines
  c.fillStyle = "rgba(0,0,0,0.16)";
  for (let y = 0; y < h; y += 6) c.fillRect(0, y, w, 2);
}

/* ── beams ─────────────────────────────────────────────────────────────────────────────────── */

function beamMaterial() {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    fog: false,
    uniforms: { uAmt: { value: 0 } },
    vertexShader: /* glsl */ `
      varying float vY; varying vec3 vN; varying vec3 vV; varying vec3 vC;
      void main() {
        vY = -position.y;
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
          m = m * instanceMatrix;
        #endif
        vC = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vC = instanceColor;
        #endif
        vec4 wp = m * vec4(position, 1.0);
        vN = normalize(mat3(m) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uAmt;
      varying float vY; varying vec3 vN; varying vec3 vV; varying vec3 vC;
      void main() {
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.4);
        float a = uAmt * edge * smoothstep(0.0, 0.12, vY) * (1.0 - smoothstep(0.55, 1.0, vY));
        gl_FragColor = vec4(vC * a, 1.0);
      }`,
  });
}

/** the beams' rigs: on the truss over the ring and either side of the screen */
const BEAMS: { o: [number, number, number]; ph: number; rx: number; rz: number; cz: number; col: string }[] = [
  { o: [-2.2, 4.6, -1.6], ph: 0.0, rx: 2.6, rz: 1.6, cz: -2.6, col: "#c9a8ff" },
  { o: [2.2, 4.6, -1.6], ph: 2.1, rx: 2.6, rz: 1.6, cz: -2.6, col: "#ff7ac8" },
  { o: [-1.0, 4.8, 0.4], ph: 4.2, rx: 2.2, rz: 1.2, cz: -1.4, col: "#ffffff" },
  { o: [1.0, 4.8, 0.4], ph: 1.3, rx: 2.2, rz: 1.2, cz: -1.4, col: "#ffffff" },
  { o: [-1.6, 3.4, -4.4], ph: 3.3, rx: 3.0, rz: 1.0, cz: -2.0, col: "#ff7ac8" },
  { o: [1.6, 3.4, -4.4], ph: 5.4, rx: 3.0, rz: 1.0, cz: -2.0, col: "#c9a8ff" },
];

/* ── pyro ──────────────────────────────────────────────────────────────────────────────────── */

/** the fountains: two at the tunnel's mouth, one on each ring post */
const TUNNEL_PYRO: [number, number, number][] = [
  [-(AISLE.tunnelHalfWidth + 0.14), FLOOR_Y, AISLE.tunnelZ + 0.05],
  [AISLE.tunnelHalfWidth + 0.14, FLOOR_Y, AISLE.tunnelZ + 0.05],
];
const RING_PYRO: [number, number, number][] = [
  [-1.46, 1.18, -1.46],
  [1.46, 1.18, -1.46],
  [-1.46, 1.18, 1.46],
  [1.46, 1.18, 1.46],
];

function pyroPoints(perFountain: number) {
  const r = rng(733);
  const emit: number[] = [];
  const vel: number[] = [];
  const seed: number[] = [];
  const fountains = [...TUNNEL_PYRO.map((o) => ({ o, kind: 0 })), ...RING_PYRO.map((o) => ({ o, kind: 1 }))];
  for (const { o, kind } of fountains)
    for (let i = 0; i < perFountain; i++) {
      emit.push(o[0], o[1], o[2], kind);
      const a = r() * Math.PI * 2;
      const spread = kind === 0 ? 0.35 : 0.5;
      const up = kind === 0 ? 4.2 + 1.6 * r() : 2.6 + 1.2 * r();
      vel.push(Math.cos(a) * spread * r(), up, Math.sin(a) * spread * r());
      // launch delay (s) over the fountain's burst, life (s), size
      seed.push(r() * (kind === 0 ? 0.9 : 0.6), 0.7 + 0.6 * r(), r(), r());
    }
  const g = new BufferGeometry();
  const n = emit.length / 4;
  g.setAttribute("position", new BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute("aEmit", new BufferAttribute(new Float32Array(emit), 4));
  g.setAttribute("aVel", new BufferAttribute(new Float32Array(vel), 3));
  g.setAttribute("aSeed", new BufferAttribute(new Float32Array(seed), 4));
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    fog: false,
    uniforms: { uAgeT: { value: -1 }, uAgeR: { value: -1 }, uScale: { value: 300 } },
    vertexShader: /* glsl */ `
      attribute vec4 aEmit; attribute vec3 aVel; attribute vec4 aSeed;
      uniform float uAgeT, uAgeR, uScale; varying float vA; varying float vHot;
      void main() {
        float age = aEmit.w < 0.5 ? uAgeT : uAgeR;
        float t = age - aSeed.x;
        float life = aSeed.y;
        vec3 p = aEmit.xyz + aVel * t + vec3(0.0, -5.2 * t * t, 0.0);
        p.y = max(p.y, ${FLOOR_Y.toFixed(2)} + 0.01);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float on = step(0.0, age) * step(0.0, t) * (1.0 - step(life, t));
        vA = on * (1.0 - smoothstep(0.3 * life, life, t));
        vHot = 1.0 - smoothstep(0.0, 0.5 * life, t);
        gl_PointSize = on * uScale * (0.014 + 0.016 * aSeed.z) * (1.0 - 0.5 * t / life) / -mv.z;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA; varying float vHot;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.05, d) * vA;
        vec3 col = mix(vec3(2.4, 0.9, 0.25), vec3(3.2, 2.6, 1.8), vHot);
        gl_FragColor = vec4(col * a, 1.0);
      }`,
  });
  const p = new Points(g, mat);
  p.frustumCulled = false;
  p.renderOrder = 12;
  p.visible = false;
  return p;
}

/* ── the venue ─────────────────────────────────────────────────────────────────────────────── */

export class Venue {
  group = new Group();
  private screen: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private tex: CanvasTexture;
  private boardKey = "";
  private led: MeshBasicMaterial;
  private beams: InstancedMesh<ConeGeometry, ShaderMaterial>;
  private pyro: Points<BufferGeometry, ShaderMaterial>;
  private geos: BufferGeometry[] = [];
  private mats: Material[] = [];
  private m4 = new Matrix4();
  private q = new Quaternion();
  private v = new Vector3();
  private v2 = new Vector3();
  private s3 = new Vector3();
  private down = new Vector3(0, -1, 0);
  private ledBase = hdr(1.1, 0.55, 1.6);
  private ledCol = new Color();

  constructor(quality: "high" | "mid", constrained: boolean) {
    const high = quality === "high";
    const F = FLOOR_Y;
    const A = AISLE;
    const add = <G extends BufferGeometry, M extends Material>(g: G, m: M) => {
      const o = new Mesh(g, m);
      this.geos.push(g);
      if (!this.mats.includes(m)) this.mats.push(m);
      this.group.add(o);
      return o;
    };

    /* the big screen */
    this.canvas = document.createElement("canvas");
    this.canvas.width = 1024;
    this.canvas.height = 512;
    this.ctx = this.canvas.getContext("2d")!;
    this.tex = new CanvasTexture(this.canvas);
    this.tex.colorSpace = SRGBColorSpace;
    this.tex.anisotropy = 4;
    // drawn again once the lettering's face has loaded
    onCalloutFont(() => (this.boardKey = ""));
    const screenMat = new MeshBasicMaterial({ map: this.tex, fog: false });
    this.screen = add(new PlaneGeometry(A.screen.w, A.screen.h).translate(0, A.screen.y, A.screen.z), screenMat);

    /* steel: the tunnel's portal and walls, the fascia up to the screen, its bezel, the ring steps */
    const steel = envLevel(new MeshStandardMaterial({ color: "#17131c", roughness: 0.42, metalness: 0.65, side: DoubleSide }), 0.45);
    const parts: BufferGeometry[] = [];
    const tw = A.tunnelHalfWidth;
    const th = A.tunnelHeight;
    const z0 = A.tunnelZ;
    const z1 = A.tunnelZ - A.tunnelDepth;
    // pillars and the lintel
    for (const sx of [-1, 1]) parts.push(new BoxGeometry(0.16, th + 0.1, 0.22).translate(sx * (tw + 0.08), F + (th + 0.1) / 2, z0));
    parts.push(new BoxGeometry(2 * tw + 0.32, 0.18, 0.24).translate(0, F + th + 0.09, z0));
    // the wings out to the cut stands, and the fascia from the lintel to the screen
    const wing = 1.3;
    for (const sx of [-1, 1]) parts.push(new BoxGeometry(wing - tw - 0.16, 1.7, 0.08).translate(sx * (tw + 0.16 + (wing - tw - 0.16) / 2), F + 0.85, z0 - 0.06));
    const fy0 = F + th + 0.18;
    const fy1 = A.screen.y - A.screen.h / 2;
    parts.push(new BoxGeometry(2 * wing, fy1 - fy0 + 0.02, 0.08).translate(0, (fy0 + fy1) / 2, z0 - 0.06));
    // the tunnel's walls, ceiling and back
    for (const sx of [-1, 1]) parts.push(new PlaneGeometry(A.tunnelDepth, th).rotateY(Math.PI / 2).translate(sx * tw, F + th / 2, (z0 + z1) / 2));
    parts.push(new PlaneGeometry(2 * tw, A.tunnelDepth).rotateX(Math.PI / 2).translate(0, F + th, (z0 + z1) / 2));
    parts.push(new PlaneGeometry(2 * tw, th).translate(0, F + th / 2, z1));
    // the screen's bezel
    parts.push(new BoxGeometry(A.screen.w + 0.14, A.screen.h + 0.14, 0.1).translate(0, A.screen.y, A.screen.z - 0.07));
    // the ring steps at the two back corners
    for (const sx of [-1, 1]) {
      const d = (STEPS.z1 - STEPS.z0) / STEPS.n;
      for (let k = 1; k <= STEPS.n; k++) {
        const top = F + (k * (STEPS.top - F)) / STEPS.n;
        const za = STEPS.z0 + (k - 1) * d;
        parts.push(new BoxGeometry(2 * STEPS.halfWidth, top - F, STEPS.z1 - za).translate(sx * STEPS.x, (top + F) / 2, (za + STEPS.z1) / 2));
      }
    }
    add(merge(parts), steel);

    /* LED trim: round the tunnel mouth and the screen, on each step's nose */
    this.led = new MeshBasicMaterial({ color: this.ledBase.clone(), fog: false });
    const leds: BufferGeometry[] = [];
    const rod = (len: number) => new CylinderGeometry(0.012, 0.012, len, 8);
    for (const sx of [-1, 1]) leds.push(rod(th).translate(sx * (tw + 0.005), F + th / 2, z0 + 0.12));
    leds.push(rod(2 * tw).rotateZ(Math.PI / 2).translate(0, F + th - 0.005, z0 + 0.12));
    const sw = A.screen.w / 2 + 0.07;
    const sh = A.screen.h / 2 + 0.07;
    for (const sy of [-1, 1]) leds.push(rod(2 * sw).rotateZ(Math.PI / 2).translate(0, A.screen.y + sy * sh, A.screen.z - 0.01));
    for (const sx of [-1, 1]) leds.push(rod(2 * sh).translate(sx * sw, A.screen.y, A.screen.z - 0.01));
    for (const sx of [-1, 1]) {
      const d = (STEPS.z1 - STEPS.z0) / STEPS.n;
      for (let k = 1; k <= STEPS.n; k++) leds.push(new BoxGeometry(2 * STEPS.halfWidth, 0.012, 0.012).translate(sx * STEPS.x, F + (k * (STEPS.top - F)) / STEPS.n + 0.004, STEPS.z0 + (k - 1) * d + 0.004));
    }
    add(merge(leds), this.led);

    /* beams: open cones with their apex at the rig, instanced */
    const nb = constrained ? 4 : BEAMS.length;
    // the apex at the origin, the mouth at y = -1 (aimed by rotating -y onto the beam)
    const cone = new ConeGeometry(1, 1, high ? 28 : 18, 1, true).translate(0, -0.5, 0);
    this.beams = new InstancedMesh(cone, beamMaterial(), nb);
    const cols = new Float32Array(nb * 3);
    const c = new Color();
    for (let i = 0; i < nb; i++) {
      c.set(BEAMS[i].col).multiplyScalar(0.55);
      cols.set([c.r, c.g, c.b], i * 3);
    }
    this.beams.instanceColor = new InstancedBufferAttribute(cols, 3);
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 10;
    this.beams.visible = false;
    this.group.add(this.beams);
    this.geos.push(cone);
    this.mats.push(this.beams.material);

    /* pyro */
    this.pyro = pyroPoints(constrained ? 14 : high ? 34 : 22);
    this.group.add(this.pyro);
    this.geos.push(this.pyro.geometry);
    this.mats.push(this.pyro.material);
  }

  /**
   * One frame of the venue from the pre-show (`f`; null during a round: the screen shows the
   * card, the beams and the pyro are off). `walker` is where the focused fighter is (for the beams
   * that pick it up), `bufferHeight` sizes the sparks. `show`: Chog Fight v3's ending (chog/v3.ts
   * lightsV3; null in v2 and in the rounds): the ring rigs' two beams on the spots it names, the pyro
   * off the posts.
   */
  update(f: PreFrame | null, info: BoardInfo, walker: Vector3 | null, bufferHeight: number, reduced: boolean, show: ShowLights | null = null) {
    const mode = f ? f.board.mode : "idle";
    const who = f ? f.board.who : -1;
    const key = `${mode}${who}${info.names.join()}${info.colors.join()}${info.odds.map((o) => o?.toFixed(2)).join()}`;
    if (key !== this.boardKey) {
      this.boardKey = key;
      drawBoard(this.ctx, this.canvas.width, this.canvas.height, mode, who, info);
      this.tex.needsUpdate = true;
    }
    const u = f ? f.u : -1;
    // the screen glows brighter for the show, and flares on the sting
    const sting = f && u >= 0 ? Math.exp(-Math.max(0, u - 1200) / 500) * (u >= 1200 ? 1 : 0) : 0;
    const bright = 0.55 + 0.45 * (f ? f.screen : 0) + (reduced ? 0.2 : 0.6) * sting;
    this.screen.material.color.setScalar(bright);
    // the LED trim takes the walking fighter's corner colour
    this.ledCol.copy(this.ledBase);
    if (f && f.focus >= 0) this.ledCol.lerp(c3.set(CORNER[f.focus as 0 | 1]).multiplyScalar(2.2), 0.7 * f.follow);
    this.led.color.copy(this.ledCol).multiplyScalar(0.6 + 0.4 * (f ? Math.max(f.beams, 1 - f.ring * 0.5) : 0.5));

    /* beams */
    const amt = f ? f.beams : show ? show.beams.amt : 0;
    this.beams.visible = amt > 0.01;
    if (this.beams.visible) {
      this.beams.material.uniforms.uAmt.value = 0.2 * amt;
      const T = reduced ? 0 : f ? u / 1000 : show ? show.ms / 1000 : 0;
      for (let i = 0; i < this.beams.count; i++) {
        const b = BEAMS[i];
        // the sweep over the hall's floor and stands
        this.v.set(b.rx * Math.sin(T * 0.55 + b.ph), FLOOR_Y, b.cz + b.rz * Math.cos(T * 0.41 + b.ph * 1.3));
        // the rigs over the ring find the walking fighter
        if (walker && i >= 2 && i < 4 && f) this.v.lerp(walker, 0.8 * f.follow);
        // v3's ending: the ring rigs on the two spots (the fighters, or the winner)
        if (show && !f && i >= 2 && i < 4) this.v.set(show.beams.x[i - 2], 0.45, 0.12);
        this.v2.set(...b.o);
        const dir = this.v.sub(this.v2);
        const len = dir.length();
        dir.divideScalar(len);
        this.q.setFromUnitVectors(this.down, dir);
        const r = len * 0.085;
        this.m4.compose(this.v2, this.q, this.s3.set(r, len, r));
        this.beams.setMatrixAt(i, this.m4);
      }
      this.beams.instanceMatrix.needsUpdate = true;
    }

    /* pyro: the latest burst at the tunnel and from the posts */
    const pt = f && f.pyroTunnel >= 0 && !reduced ? f.pyroTunnel / 1000 : -1;
    const pr = f && f.pyroRing >= 0 && !reduced ? f.pyroRing / 1000 : !f && show && show.pyro >= 0 && !reduced ? show.pyro / 1000 : -1;
    const on = (a: number) => a >= 0 && a < 2.4;
    this.pyro.visible = on(pt) || on(pr);
    const pu = this.pyro.material.uniforms;
    pu.uAgeT.value = on(pt) ? pt : -1;
    pu.uAgeR.value = on(pr) ? pr : -1;
    pu.uScale.value = bufferHeight * 1.1;
  }

  dispose() {
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.tex.dispose();
  }
}

const c3 = new Color();
