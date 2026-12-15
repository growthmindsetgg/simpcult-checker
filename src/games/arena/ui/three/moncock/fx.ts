/**
 * The pit's particles, each a pure function of the show clock and its spawn record, so a burst
 * replays identically and never depends on frame rate:
 *  - feathers knocked loose on a hit, drifting down and settling on the sand;
 *  - the impact star: a cartoon flash at the point of contact that briefly crosses the bloom
 *    threshold;
 *  - gold confetti when the player's pick wins, glinting over the bloom threshold as each
 *    piece turns, then lying still on the sand.
 */
import {
  AdditiveBlending,
  Color,
  DoubleSide,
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
      return;
    }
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

  return { objects: [feathers, star, confetti], spawnFeathers, spawnStar, spawnConfetti, update };
}
