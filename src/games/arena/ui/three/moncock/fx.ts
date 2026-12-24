/**
 * The pit's particles, each a pure function of the show clock and its spawn record, so a burst
 * replays identically and never depends on frame rate:
 *  - feathers knocked loose on a hit, drifting down and settling on the sand;
 *  - the impact star: a cartoon flash at the point of contact that briefly crosses the bloom
 *    threshold;
 *  - gold confetti when the player's pick wins, glinting over the bloom threshold as each
 *    piece turns, then lying still on the sand;
 *  - spray on a landed blow: sweat drops and, on the heavy ones, hot sparks, scaled by power;
 *  - a sand-dust puff where a bird hits the floor (a knockdown, the KO);
 *  - the anticipation glint: a sharp four-point sparkle on the glove (or spur) loading a power
 *    blow, driven per frame by the scene.
 */
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  Vector3,
  type Camera,
} from "three";
import { Bag, rng } from "./util";

type Feather = { t0: number; o: Vector3; v: Vector3; spin: Vector3; ph: number; color: Color; size: number };
type Drop = { t0: number; o: Vector3; v: Vector3; size: number; life: number; color: Color };
type Puff = { t0: number; o: Vector3; v: Vector3; size: number; life: number };
type Bit = { o: Vector3; v: Vector3; spin: number; axis: Vector3; ph: number; hue: number };

const G_FEATHER = 2.6;
const K_FEATHER = 5.5;

function featherShape() {
  const s = new Shape();
  s.moveTo(0, -0.06);
  s.quadraticCurveTo(0.022, -0.02, 0.016, 0.03);
  s.quadraticCurveTo(0.008, 0.06, 0, 0.068);
  s.quadraticCurveTo(-0.01, 0.055, -0.017, 0.02);
  s.quadraticCurveTo(-0.02, -0.025, 0, -0.06);
  return new ShapeGeometry(s, 6);
}

export function buildFx(bag: Bag, opts: { quality: "high" | "mid"; constrained: boolean }) {
  const high = opts.quality === "high";
  const dummy = new Object3D();

  // ── feathers ───────────────────────────────────────────────────────────────────
  const FN = high ? 48 : 30;
  const featherMat = bag.add(new MeshPhysicalMaterial({ color: "#ffffff", side: DoubleSide, roughness: 0.5, sheen: 1, sheenColor: new Color("#e8c0ff"), iridescence: 0.5, iridescenceIOR: 1.4 }));
  const feathers = new InstancedMesh(bag.add(featherShape()), featherMat, FN);
  feathers.count = 0;
  feathers.frustumCulled = false;
  bag.add({ dispose: () => feathers.dispose() });
  const fpool: Feather[] = [];
  let fnext = 0;

  /** throw `n` feathers from `at`, away along `dir` (±1 on x) */
  function spawnFeathers(seed: number, t0: number, at: Vector3, dir: number, n: number, color: Color) {
    const r = rng(seed);
    for (let i = 0; i < n; i++) {
      const f: Feather = {
        t0,
        o: at.clone().add(new Vector3((r() - 0.5) * 0.15, (r() - 0.5) * 0.25, (r() - 0.5) * 0.2)),
        v: new Vector3(dir * (0.6 + r() * 1.6), 0.9 + r() * 1.8, (r() - 0.3) * 1.4),
        spin: new Vector3((r() - 0.5) * 9, (r() - 0.5) * 9, (r() - 0.5) * 9),
        ph: r() * 6.28,
        color: color.clone().lerp(new Color("#ffffff"), r() * 0.25),
        size: 0.8 + r() * 0.7,
      };
      if (fpool.length < FN) fpool.push(f);
      else fpool[fnext] = f;
      fnext = (fnext + 1) % FN;
    }
  }

  // ── the impact star ──────────────────────────────────────────────────────────────
  const starMat = bag.add(
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
      uniforms: { uK: { value: 0 }, uColor: { value: new Color("#ffd1ec") }, uSpin: { value: 0 } },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uK; uniform vec3 uColor; uniform float uSpin; varying vec2 vUv;
        void main(){
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          float a = atan(p.y, p.x) + uSpin;
          float spikes = 0.42 + 0.58 * pow(abs(cos(a * 4.0)), 6.0);
          float star = 1.0 - smoothstep(spikes * 0.55, spikes * 0.95, r);
          float core = 1.0 - smoothstep(0.0, 0.35, r);
          float ring = smoothstep(0.62, 0.72, r) * (1.0 - smoothstep(0.72, 0.8, r)) * 0.5;
          vec3 c = mix(uColor, vec3(1.0), core) * (star * 2.4 + core * 3.2 + ring);
          gl_FragColor = vec4(c * uK, 1.0);
        }`,
    }),
  );
  const star = new Mesh(bag.add(new PlaneGeometry(1, 1)), starMat);
  star.visible = false;
  star.renderOrder = 10;
  star.frustumCulled = false;
  let starT0 = -1e9;
  let starPower = 0;
  const starAt = new Vector3();
  function spawnStar(t0: number, at: Vector3, power: number, color: Color) {
    starT0 = t0;
    starPower = power;
    starAt.copy(at);
    starMat.uniforms.uColor.value.copy(color);
    starMat.uniforms.uSpin.value = (t0 * 0.37) % 6.28;
  }

  // ── the anticipation glint (one at a time; level set per frame) ─────────────────────
  const glintMat = bag.add(
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: AdditiveBlending,
      uniforms: { uK: { value: 0 }, uSpin: { value: 0 } },
      vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uK; uniform float uSpin; varying vec2 vUv;
        void main(){
          vec2 p = vUv * 2.0 - 1.0;
          float c = cos(uSpin), s = sin(uSpin);
          p = mat2(c, -s, s, c) * p;
          float r = length(p);
          float rays = max(1.0 - smoothstep(0.0, 0.06, abs(p.x)) , 1.0 - smoothstep(0.0, 0.06, abs(p.y))) * (1.0 - smoothstep(0.2, 1.0, r));
          float core = 1.0 - smoothstep(0.0, 0.22, r);
          vec3 col = vec3(1.0, 0.93, 0.78) * (rays * 2.6 + core * 3.0);
          gl_FragColor = vec4(col * uK, 1.0);
        }`,
    }),
  );
  const glint = new Mesh(bag.add(new PlaneGeometry(1, 1)), glintMat);
  glint.visible = false;
  glint.renderOrder = 11;
  glint.frustumCulled = false;
  /** level 0..1 (0 hides); spin from the show clock */
  function setGlint(level: number, at: Vector3, camera: Camera, showMs: number) {
    glint.visible = level > 0.01;
    if (!glint.visible) return;
    glint.position.copy(at);
    glint.quaternion.copy(camera.quaternion);
    glint.scale.setScalar(0.16 + 0.36 * level);
    glintMat.uniforms.uK.value = level;
    glintMat.uniforms.uSpin.value = showMs * 0.004;
  }

  // ── spray: sweat and sparks ────────────────────────────────────────────────────────
  const DN = high ? 72 : 40;
  const dropMat = bag.add(new MeshBasicMaterial({ color: "#ffffff", fog: false, toneMapped: false }));
  const drops = new InstancedMesh(bag.add(new IcosahedronGeometry(1, 0)), dropMat, DN);
  drops.count = 0;
  drops.frustumCulled = false;
  bag.add({ dispose: () => drops.dispose() });
  const dpool: Drop[] = [];
  let dnext = 0;
  const sweat = new Color().setRGB(0.85, 0.95, 1.15);
  const spark = new Color().setRGB(3.2, 1.9, 0.6);
  /** a burst of `n` drops from `at`, away along `dir` (±1 on x); sparks on the heavy ones (power 0..1) */
  function spawnSpray(seed: number, t0: number, at: Vector3, dir: number, power: number) {
    const r = rng(seed);
    const n = Math.round(4 + 14 * power);
    for (let i = 0; i < n; i++) {
      const hot = power > 0.55 && r() < 0.45;
      const d: Drop = {
        t0,
        o: at.clone().add(new Vector3((r() - 0.5) * 0.08, (r() - 0.5) * 0.1, (r() - 0.5) * 0.1)),
        v: new Vector3(dir * (0.8 + r() * 2.4) * (0.6 + power), 0.6 + r() * 2.2, (r() - 0.35) * 1.8),
        size: hot ? 0.008 + r() * 0.006 : 0.01 + r() * 0.012,
        life: hot ? 260 + r() * 240 : 520 + r() * 420,
        color: hot ? spark : sweat,
      };
      if (dpool.length < DN) dpool.push(d);
      else dpool[dnext] = d;
      dnext = (dnext + 1) % DN;
    }
  }

  // ── dust ───────────────────────────────────────────────────────────────────────────
  const PN = high ? 28 : 16;
  const puffGeo = bag.add(new PlaneGeometry(1, 1));
  const puffAlpha = new InstancedBufferAttribute(new Float32Array(PN), 1);
  puffGeo.setAttribute("aAlpha", puffAlpha);
  const puffMat = bag.add(
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uColor: { value: new Color("#7a5c44") } },
      vertexShader: /* glsl */ `attribute float aAlpha; varying vec2 vUv; varying float vA;
        void main(){ vUv = uv; vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `uniform vec3 uColor; varying vec2 vUv; varying float vA;
        void main(){ float r = length(vUv * 2.0 - 1.0); float a = (1.0 - smoothstep(0.15, 1.0, r)) * vA; if (a < 0.003) discard; gl_FragColor = vec4(uColor, a); }`,
    }),
  );
  const puffs = new InstancedMesh(puffGeo, puffMat, PN);
  puffs.count = 0;
  puffs.frustumCulled = false;
  puffs.renderOrder = 3;
  bag.add({ dispose: () => puffs.dispose() });
  const ppool: Puff[] = [];
  let pnext = 0;
  /** a ring of dust rolling out over the sand from `at` (on the floor); power 0..1 */
  function spawnDust(seed: number, t0: number, at: Vector3, power: number) {
    const r = rng(seed);
    const n = Math.round(6 + 6 * power);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + r() * 0.5;
      const sp = 0.45 + r() * 0.6 * (0.6 + power);
      // a low ring rolling out from under the bird, not a cloud over it
      const u: Puff = { t0: t0 + r() * 60, o: at.clone().add(new Vector3(Math.cos(a) * 0.3, 0.04, Math.sin(a) * 0.24)), v: new Vector3(Math.cos(a) * sp, 0.05 + r() * 0.08, Math.sin(a) * sp * 0.8), size: 0.1 + r() * 0.08 * (0.6 + power), life: 900 + r() * 500 };
      if (ppool.length < PN) ppool.push(u);
      else ppool[pnext] = u;
      pnext = (pnext + 1) % PN;
    }
  }

  // ── confetti ─────────────────────────────────────────────────────────────────────
  const CN = high ? 180 : opts.constrained ? 70 : 110;
  const confettiMat = bag.add(new MeshBasicMaterial({ color: "#ffffff", side: DoubleSide, fog: false }));
  const confetti = new InstancedMesh(bag.add(new PlaneGeometry(0.038, 0.058)), confettiMat, CN);
  confetti.count = 0;
  confetti.frustumCulled = false;
  bag.add({ dispose: () => confetti.dispose() });
  const bits: Bit[] = [];
  let confT0 = -1;
  function spawnConfetti(t0: number, at: Vector3) {
    const r = rng(9001);
    bits.length = 0;
    for (let i = 0; i < CN; i++) {
      const a = r() * Math.PI * 2;
      const up = 1.4 + r() * 2.2;
      const out = 0.8 + r() * 2.2;
      bits.push({
        o: at.clone().add(new Vector3((r() - 0.5) * 0.3, r() * 0.2, (r() - 0.5) * 0.3)),
        v: new Vector3(Math.cos(a) * out, up, Math.sin(a) * out * 0.7 + 0.4),
        spin: 6 + r() * 14,
        axis: new Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(),
        ph: r() * 6.28,
        hue: r(),
      });
    }
    confT0 = t0;
  }

  const q = new Quaternion();
  const col = new Color();
  const gold = new Color().setRGB(1.0, 0.62, 0.16);
  const goldPale = new Color().setRGB(1.0, 0.8, 0.42);
  const p = new Vector3();

  /** showMs: ms into the show (−1 = no round: hide everything) */
  function update(showMs: number, camera: Camera, reduced: boolean) {
    if (showMs < 0) {
      feathers.count = 0;
      confetti.count = 0;
      star.visible = false;
      fpool.length = 0;
      fnext = 0;
      bits.length = 0;
      confT0 = -1;
      starT0 = -1e9;
      drops.count = 0;
      dpool.length = 0;
      dnext = 0;
      puffs.count = 0;
      ppool.length = 0;
      pnext = 0;
      glint.visible = false;
      return;
    }
    // spray: ballistic with a little drag, shrinking out over its life
    drops.count = dpool.length;
    for (let i = 0; i < dpool.length; i++) {
      const d = dpool[i];
      const age = showMs - d.t0;
      const t = Math.max(0, age / 1000);
      const K = 2.2;
      const e = (1 - Math.exp(-K * t)) / K;
      p.set(d.o.x + d.v.x * e, d.o.y + d.v.y * e - 4.2 * t * t, d.o.z + d.v.z * e);
      const alive = age >= 0 && age < d.life && p.y > 0.01;
      dummy.position.copy(p);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(d.size, d.size * 1.6, d.size).multiplyScalar(alive ? 1 - (age / d.life) ** 2 : 0);
      dummy.updateMatrix();
      drops.setMatrixAt(i, dummy.matrix);
      drops.setColorAt(i, d.color);
    }
    drops.instanceMatrix.needsUpdate = true;
    if (drops.instanceColor) drops.instanceColor.needsUpdate = true;
    // dust: billboards growing and fading as they roll out
    puffs.count = ppool.length;
    for (let i = 0; i < ppool.length; i++) {
      const u = ppool[i];
      const age = showMs - u.t0;
      const k = Math.max(0, Math.min(1, age / u.life));
      const t = Math.max(0, age / 1000);
      const e = (1 - Math.exp(-2.5 * t)) / 2.5;
      dummy.position.set(u.o.x + u.v.x * e, u.o.y + u.v.y * e, u.o.z + u.v.z * e);
      dummy.quaternion.copy(camera.quaternion);
      dummy.scale.setScalar(u.size * (0.5 + 1.6 * Math.sqrt(k)));
      dummy.updateMatrix();
      puffs.setMatrixAt(i, dummy.matrix);
      puffAlpha.setX(i, age < 0 || k >= 1 ? 0 : 0.4 * Math.min(1, age / 90) * (1 - k) ** 1.5 * (reduced ? 0.6 : 1));
    }
    puffs.instanceMatrix.needsUpdate = true;
    puffAlpha.needsUpdate = true;
    // feathers
    feathers.count = fpool.length;
    for (let i = 0; i < fpool.length; i++) {
      const f = fpool[i];
      const t = Math.max(0, (showMs - f.t0) / 1000);
      const e = 1 - Math.exp(-K_FEATHER * t);
      const term = G_FEATHER / K_FEATHER;
      p.set(f.o.x + (f.v.x / K_FEATHER) * e, f.o.y + ((f.v.y + term) / K_FEATHER) * e - term * t, f.o.z + (f.v.z / K_FEATHER) * e);
      p.x += Math.sin(t * 4.2 + f.ph) * 0.09 * Math.min(1, t * 2);
      p.z += Math.cos(t * 3.1 + f.ph) * 0.05 * Math.min(1, t * 2);
      const landed = p.y <= 0.012;
      if (landed) p.y = 0.012;
      dummy.position.copy(p);
      if (landed) dummy.rotation.set(-Math.PI / 2, 0, f.ph);
      else dummy.rotation.set(f.spin.x * t * 0.5 + Math.sin(t * 5 + f.ph) * 0.6, f.spin.y * t * 0.5, f.spin.z * t * 0.3 + f.ph);
      const appear = Math.min(1, t * 12);
      dummy.scale.setScalar(f.size * 1.3 * appear);
      dummy.updateMatrix();
      feathers.setMatrixAt(i, dummy.matrix);
      feathers.setColorAt(i, f.color);
    }
    feathers.instanceMatrix.needsUpdate = true;
    if (feathers.instanceColor) feathers.instanceColor.needsUpdate = true;

    // impact star: ~140 ms pop
    const st = (showMs - starT0) / 140;
    if (st >= 0 && st < 1) {
      star.visible = true;
      star.position.copy(starAt);
      star.quaternion.copy(camera.quaternion);
      const s = (0.35 + 0.45 * starPower) * (0.7 + 0.5 * Math.sin(Math.min(1, st * 2) * Math.PI * 0.5)) * (reduced ? 0.7 : 1);
      star.scale.setScalar(s);
      starMat.uniforms.uK.value = (1 - st) * (1 - st) * (reduced ? 0.6 : 1);
    } else star.visible = false;

    // confetti
    if (confT0 >= 0) {
      confetti.count = bits.length;
      const t = Math.max(0, (showMs - confT0) / 1000);
      const K = 2.8;
      const Gc = 2.4;
      const term = Gc / K;
      for (let i = 0; i < bits.length; i++) {
        const b = bits[i];
        const e = 1 - Math.exp(-K * t);
        p.set(b.o.x + (b.v.x / K) * e, b.o.y + ((b.v.y + term) / K) * e - term * t, b.o.z + (b.v.z / K) * e);
        p.x += Math.sin(t * 3 + b.ph) * 0.12 * Math.min(1, t);
        let glint: number;
        if (p.y <= 0.008) {
          p.y = 0.008 + (i % 5) * 0.0004;
          dummy.position.copy(p);
          dummy.rotation.set(-Math.PI / 2, 0, b.ph);
          glint = 1.15;
        } else {
          dummy.position.copy(p);
          const ang = b.ph + b.spin * t;
          q.setFromAxisAngle(b.axis, ang);
          dummy.quaternion.copy(q);
          // a glint when the piece turns face-on: well over the bloom threshold
          glint = 1.1 + 5.0 * Math.pow(Math.abs(Math.cos(ang)), 14);
        }
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        confetti.setMatrixAt(i, dummy.matrix);
        col.copy(b.hue < 0.75 ? gold : goldPale).multiplyScalar(glint);
        confetti.setColorAt(i, col);
      }
      confetti.instanceMatrix.needsUpdate = true;
      if (confetti.instanceColor) confetti.instanceColor.needsUpdate = true;
    } else confetti.count = 0;
  }

  // pre-create instance colour buffers so the first burst doesn't recompile the programs
  feathers.setColorAt(0, new Color("#ffffff"));
  confetti.setColorAt(0, new Color("#ffffff"));
  drops.setColorAt(0, new Color("#ffffff"));

  return { objects: [feathers, star, confetti, drops, puffs, glint], spawnFeathers, spawnStar, spawnConfetti, spawnSpray, spawnDust, setGlint, update };
}
