/**
 * Chog Fight effects, each one mesh: the floating HP bars (brass-framed glass, the fighter's
 * accent fill, a lagging damage ghost), the floor discs (contact shadow and the gold pick ring),
 * the impact star, the gold win confetti (instanced; its sparkle crosses the bloom threshold),
 * the KO dizzy stars and the dust in the key light. All of it is a pure function of the show
 * clock, so a frame skipped is a frame skipped, never a burst missed.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  Object3D,
  PlaneGeometry,
  Points,
  Quaternion,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  Vector3,
  type Camera,
  type Texture,
} from "three";
import { rng, starTexture } from "./textures";

/* ── HP bar ───────────────────────────────────────────────────────────────────────────────── */

export class HpBar {
  mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  constructor() {
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      fog: false,
      uniforms: {
        uHp: { value: 1 },
        uGhost: { value: 1 },
        uColor: { value: new Color(1, 0.5, 0.8) },
        uFlash: { value: 0 },
        uAlpha: { value: 0 },
        uMirror: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uHp, uGhost, uFlash, uAlpha, uMirror; uniform vec3 uColor;
        varying vec2 vUv;
        float box(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
        void main() {
          vec2 p = (vUv - 0.5) * vec2(1.0, 0.16);
          float outer = box(p, vec2(0.5, 0.08), 0.06);
          float inner = box(p, vec2(0.47, 0.05), 0.045);
          float aa = fwidth(outer) * 1.2;
          float frame = smoothstep(aa, -aa, outer) * smoothstep(-aa, aa, inner);
          float inside = smoothstep(aa, -aa, inner);
          // the bar drains toward the centre of the screen: mirrored for the right-hand fighter
          float x = mix(vUv.x, 1.0 - vUv.x, uMirror);
          float u = (x - 0.03) / 0.94;
          float fill = step(u, uHp);
          float ghost = step(u, uGhost) * (1.0 - fill);
          // brass frame: a vertical gradient with a bright lip
          vec3 brass = mix(vec3(0.42, 0.27, 0.07), vec3(1.15, 0.86, 0.42), smoothstep(-0.08, 0.06, p.y));
          float low = 1.0 - smoothstep(0.18, 0.32, uHp);
          vec3 c = mix(uColor, vec3(1.25, 0.18, 0.3), low);
          vec3 glass = vec3(0.05, 0.02, 0.07);
          float sheen = smoothstep(0.02, 0.05, p.y) * 0.5;
          vec3 fillC = c * (1.05 + 0.45 * smoothstep(-0.05, 0.05, p.y)) + uFlash * vec3(2.2, 1.9, 2.1);
          vec3 col = glass + fill * fillC + ghost * vec3(1.1, 0.95, 1.0) * 0.8 + sheen * 0.18;
          col = mix(col, brass, frame);
          float a = max(frame, inside * 0.92) * uAlpha;
          gl_FragColor = vec4(col, a);
        }`,
    });
    this.mesh = new Mesh(new PlaneGeometry(0.62, 0.1), mat);
    this.mesh.renderOrder = 10;
    this.mesh.frustumCulled = false;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/* ── floor disc: contact shadow + gold pick ring ──────────────────────────────────────────── */

export class FloorDisc {
  mesh: Mesh<CircleGeometry, ShaderMaterial>;
  constructor(shadowAmt: number) {
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: { uPick: { value: 0 }, uShadow: { value: shadowAmt }, uTime: { value: 0 }, uSpread: { value: 1 } },
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uPick, uShadow, uTime, uSpread;
        varying vec2 vP;
        void main() {
          float r = length(vP * vec2(1.0, 1.0 / uSpread));
          float sh = uShadow * pow(1.0 - smoothstep(0.0, 0.34, r), 1.6);
          float ring = smoothstep(0.012, 0.0, abs(r - 0.44)) + 0.35 * smoothstep(0.06, 0.0, abs(r - 0.44));
          float a = atan(vP.y, vP.x);
          float ticks = 0.55 + 0.45 * smoothstep(0.2, 0.8, 0.5 + 0.5 * sin(a * 12.0 + uTime * 1.6));
          vec3 gold = vec3(1.45, 1.02, 0.38) * ticks;
          float ra = ring * uPick;
          vec3 col = gold * ra;
          float alpha = max(sh, ra);
          gl_FragColor = vec4(col / max(alpha, 1e-3) * step(0.001, ra), alpha);
        }`,
    });
    this.mesh = new Mesh(new CircleGeometry(0.5, 64).rotateX(-Math.PI / 2), mat);
    this.mesh.position.y = 0.003;
    this.mesh.renderOrder = 2;
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/* ── impact star ──────────────────────────────────────────────────────────────────────────── */

export class ImpactStar {
  mesh: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private tex: Texture;
  constructor() {
    this.tex = starTexture();
    this.mesh = new Mesh(
      new PlaneGeometry(1, 1),
      new MeshBasicMaterial({ map: this.tex, transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending, fog: false, color: new Color(0, 0, 0) }),
    );
    this.mesh.renderOrder = 12;
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }
  /** `age` seconds since the contact frame, `p` the blow's power, `seed` turns the star per blow */
  show(at: Vector3, age: number, p: number, seed: number, cam: Camera) {
    if (age < 0 || age > 0.3) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    this.mesh.position.copy(at);
    this.mesh.quaternion.copy(cam.quaternion);
    this.mesh.rotateZ(seed * 2.1);
    const grow = 1 - Math.exp(-age / 0.045);
    const s = (0.22 + 0.36 * p) * (0.55 + 0.6 * grow);
    this.mesh.scale.set(s, s, s);
    // heavy blows cross the bloom threshold for a few frames; jabs stay a crisp white flash
    const I = (1.1 + 3.4 * p) * Math.exp(-age / 0.07);
    this.mesh.material.color.setRGB(I, I * 0.86, I * 0.96);
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.tex.dispose();
  }
}

/* ── gold confetti ────────────────────────────────────────────────────────────────────────── */

type Bit = { v: Vector3; spin: Vector3; rate: number; drag: number; flutter: number; phase: number; hot: boolean; delay: number };

export class Confetti {
  mesh: InstancedMesh;
  private bits: Bit[] = [];
  private q = new Quaternion();
  private p = new Vector3();
  private c = new Color();
  private o = new Object3D();
  constructor(count: number) {
    const geo = new PlaneGeometry(0.034, 0.02);
    this.mesh = new InstancedMesh(geo, new MeshBasicMaterial({ side: DoubleSide, toneMapped: true }), count);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    const r = rng(42);
    for (let i = 0; i < count; i++) {
      const a = r() * Math.PI * 2;
      const up = 2.6 + r() * 2.2;
      const out = 0.5 + r() * 1.3;
      this.bits.push({
        v: new Vector3(Math.cos(a) * out, up, Math.sin(a) * out * 0.8 + 0.25),
        spin: new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        rate: 6 + r() * 14,
        drag: 1.6 + r() * 1.4,
        flutter: 0.06 + r() * 0.12,
        phase: r() * 6.28,
        hot: r() < 0.45,
        delay: r() * 0.18,
      });
      this.mesh.setColorAt(i, this.c.setRGB(1, 0.8, 0.3));
    }
  }
  /** `age` seconds since the burst from `origin`; `fade` 0..1 clears it away */
  update(age: number, origin: Vector3, fade: number) {
    if (age < 0 || fade <= 0) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    const g = 9.8 * 0.55;
    this.bits.forEach((b, i) => {
      const t = Math.max(0, age - b.delay);
      const k = b.drag;
      const e = (1 - Math.exp(-k * t)) / k;
      const vt = g / k; // terminal fall speed
      this.p.set(origin.x + b.v.x * e, origin.y + (b.v.y + vt) * e - vt * t, origin.z + b.v.z * e);
      this.p.x += Math.sin(t * 5 + b.phase) * b.flutter * Math.min(1, t);
      const inRing = Math.abs(this.p.x) < 1.48 && Math.abs(this.p.z) < 1.48;
      const floor = inRing ? 0.004 : -0.496;
      let landed = false;
      if (this.p.y < floor) {
        this.p.y = floor;
        landed = true;
      }
      if (landed) {
        this.o.rotation.set(-Math.PI / 2, 0, b.phase);
      } else {
        this.q.setFromAxisAngle(b.spin, t * b.rate + b.phase);
        this.o.quaternion.copy(this.q);
      }
      this.o.position.copy(this.p);
      const sc = (t > 0 ? 1 : 0) * fade;
      this.o.scale.set(sc, sc, sc);
      this.o.updateMatrix();
      this.mesh.setMatrixAt(i, this.o.matrix);
      // glint: bright when a face turns to the light; the hot ones cross the bloom threshold
      const glint = landed ? 0.35 : Math.pow(Math.abs(Math.sin(t * b.rate * 0.5 + b.phase)), 6);
      const I = b.hot ? 1.1 + 4.2 * glint : 0.8 + 0.9 * glint;
      this.mesh.setColorAt(i, this.c.setRGB(1.0 * I, 0.74 * I, 0.28 * I));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicMaterial).dispose();
    this.mesh.dispose();
  }
}

/* ── KO dizzy stars ───────────────────────────────────────────────────────────────────────── */

export class DizzyStars {
  mesh: InstancedMesh;
  private o = new Object3D();
  constructor() {
    const s = new Shape();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
      const r = i % 2 ? 0.018 : 0.042;
      if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    this.mesh = new InstancedMesh(new ShapeGeometry(s), new MeshBasicMaterial({ color: new Color().setRGB(2.4, 1.75, 0.55), side: DoubleSide }), 3);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }
  update(t: number, at: Vector3, amt: number) {
    if (amt <= 0) {
      this.mesh.visible = false;
      return;
    }
    this.mesh.visible = true;
    for (let i = 0; i < 3; i++) {
      const a = t * 3.2 + (i / 3) * Math.PI * 2;
      this.o.position.set(at.x + Math.cos(a) * 0.24, at.y + 0.04 * Math.sin(a * 2), at.z + Math.sin(a) * 0.24);
      this.o.rotation.set(0, -a, t * 4 + i);
      this.o.scale.setScalar(amt * (0.85 + 0.3 * Math.sin(t * 6 + i)));
      this.o.updateMatrix();
      this.mesh.setMatrixAt(i, this.o.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as MeshBasicMaterial).dispose();
    this.mesh.dispose();
  }
}

/* ── dust in the key light ────────────────────────────────────────────────────────────────── */

export class Dust {
  points: Points<BufferGeometry, ShaderMaterial>;
  constructor(count: number) {
    const r = rng(9);
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = r() * Math.PI * 2;
      const rad = Math.sqrt(r()) * 1.2;
      pos[i * 3] = Math.cos(a) * rad;
      pos[i * 3 + 1] = r() * 3.2;
      pos[i * 3 + 2] = Math.sin(a) * rad;
      seed[i] = r();
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setAttribute("seed", new BufferAttribute(seed, 1));
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uScale: { value: 300 } },
      vertexShader: /* glsl */ `
        attribute float seed; uniform float uTime, uScale; varying float vA;
        void main() {
          vec3 p = position;
          p.y = mod(p.y + uTime * (0.02 + 0.03 * seed), 3.2);
          p.x += sin(uTime * 0.3 + seed * 30.0) * 0.08;
          p.z += cos(uTime * 0.27 + seed * 20.0) * 0.08;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uScale * (0.006 + 0.008 * seed) / -mv.z;
          // brightest in the cone's middle, gone at its ends
          vA = smoothstep(0.0, 0.6, p.y) * (1.0 - smoothstep(2.4, 3.2, p.y)) * (0.4 + 0.6 * fract(seed * 7.0));
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, d) * vA;
          gl_FragColor = vec4(vec3(1.0, 0.85, 0.7) * a * 0.55, 1.0);
        }`,
    });
    this.points = new Points(g, mat);
    this.points.frustumCulled = false;
  }
  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}

/* ── impact spray: sweat and spit off a landed blow, canvas dust off a knockdown ─────────── */

/**
 * A burst of droplets, a pure function of (origin, age, power, seed): the same blow sprays the
 * same way on every screen and in the replay. `dir` is the way the blow travels (+1 / -1 on x).
 */
export class Spray {
  points: Points<BufferGeometry, ShaderMaterial>;
  private n: number;
  constructor(count: number) {
    this.n = count;
    const r = rng(23);
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      seed[i * 4] = r();
      seed[i * 4 + 1] = r();
      seed[i * 4 + 2] = r();
      seed[i * 4 + 3] = r();
    }
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setAttribute("seed", new BufferAttribute(seed, 4));
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      fog: false,
      uniforms: {
        uOrigin: { value: new Vector3() },
        uAge: { value: -1 },
        uPow: { value: 1 },
        uDir: { value: 1 },
        uSeed: { value: 0 },
        uScale: { value: 300 },
        uDust: { value: 0 },
        uColor: { value: new Color(0.85, 0.93, 1.0) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 seed; uniform vec3 uOrigin; uniform float uAge, uPow, uDir, uSeed, uScale, uDust; varying float vA;
        void main() {
          vec4 s = fract(seed + uSeed * vec4(0.137, 0.271, 0.413, 0.619));
          // a cone along the blow's direction (sweat), or a flat ring on the canvas (dust)
          float a = (s.x - 0.5) * mix(1.9, 6.283, uDust);
          float e = mix((s.y - 0.25) * 1.6, 0.08 + 0.25 * s.y, uDust);
          float sp = (0.9 + 1.9 * s.z) * mix(uPow, 0.55, uDust);
          vec3 v = mix(vec3(uDir * cos(a) * cos(e), sin(e), sin(a) * cos(e)), vec3(cos(a) * cos(e), sin(e), sin(a) * cos(e)), uDust) * sp;
          float t = max(uAge, 0.0);
          float drag = mix(1.0, 3.5, uDust);
          vec3 p = uOrigin + v * (1.0 - exp(-drag * t)) / drag + vec3(0.0, -mix(4.2, 0.2, uDust) * t * t, 0.0);
          p.y = max(p.y, 0.02);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float life = mix(0.55, 1.3, uDust) * (0.6 + 0.4 * s.w);
          vA = uAge < 0.0 ? 0.0 : (1.0 - smoothstep(0.0, life, t)) * step(s.w, mix(0.45 + 0.55 * min(uPow, 1.0), 1.0, uDust));
          gl_PointSize = uScale * mix(0.011 + 0.012 * s.z, 0.03 + 0.04 * s.z * (1.0 + t), uDust) / -mv.z;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uDust; varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, mix(0.15, 0.0, uDust), d) * vA;
          gl_FragColor = vec4(uColor * a * mix(1.4, 0.35, uDust), 1.0);
        }`,
    });
    this.points = new Points(g, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 11;
  }
  /** `age` s since the contact (negative hides it) */
  show(origin: Vector3, age: number, power: number, dir: number, seed: number, dust: boolean, bufferHeight: number) {
    const u = this.points.material.uniforms;
    const life = dust ? 1.4 : 0.6;
    const on = age >= 0 && age < life;
    this.points.visible = on;
    if (!on) return;
    u.uOrigin.value.copy(origin);
    u.uAge.value = age;
    u.uPow.value = power;
    u.uDir.value = dir;
    u.uSeed.value = seed;
    u.uDust.value = dust ? 1 : 0;
    u.uScale.value = bufferHeight * 1.1;
    if (dust) u.uColor.value.setRGB(0.75, 0.58, 0.72);
    else u.uColor.value.setRGB(0.85, 0.93, 1.0);
  }
  get count() {
    return this.n;
  }
  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}
