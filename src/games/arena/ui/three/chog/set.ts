/**
 * The velvet back room's fight pit: a small raised ring with a spot-lit plum canvas, polished
 * brass corner posts and trims, satin ropes on three sides (the camera is ringside, so the near
 * side is open), magenta turnbuckle pads, a velvet apron, a lacquered floor, a folded velvet
 * curtain, neon edges and a neon sign.
 *
 * Every static piece that shares a material is merged into one mesh (posts + trims, ropes, pads,
 * neon), so the whole set is about a dozen draw calls.
 *
 * The stands are cut at the back for the ring walks' aisle (chog/entrance.ts AISLE: the walkway
 * from the tunnel under the big screen to the ring steps; chog/venue.ts builds those).
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  HemisphereLight,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  SpotLight,
  TubeGeometry,
  Vector2,
  Vector3,
  type Material,
  type Texture,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Crowd, arcSeats } from "../crowd/crowd";
import { CHOG_TEES } from "../crowd/tees";
import { brassMaterial, capSpec, envLevel, hdr, velvetMaterial } from "./materials";
import { ROOM } from "./palette";
import { matTexture, neonSignTexture, rampTexture } from "./textures";
import { AISLE, STEPS } from "./entrance";
import { ringBrand } from "./ringbrand";

export const RING = { half: 1.5, apron: 0.5, post: 1.12, ropes: [0.36, 0.66, 0.96] } as const;

/**
 * The seats: five tiers of black steel risers on the far side and the flanks of the ring (the
 * camera's side stays open), ringside on the floor, each tier a step up. Angles as atan2(x, z).
 */
export const STANDS = { rows: 5, r0: 2.65, dr: 0.62, rise: 0.3, from: Math.PI * 0.56, to: Math.PI * 1.44, scale: 1.18 } as const;

const merge = (parts: BufferGeometry[]) => {
  const m = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)), false);
  parts.forEach((p) => p.dispose());
  if (!m) throw new Error("set merge failed");
  return m;
};

/** a soft additive cone of haze under the key light */
function hazeMaterial() {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: { uColor: { value: new Color(1.0, 0.82, 0.62) }, uAmt: { value: 0.05 } },
    vertexShader: /* glsl */ `
      varying float vY; varying vec3 vN; varying vec3 vV;
      void main() {
        vY = uv.y;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vN = normalize(mat3(modelMatrix) * normal);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uAmt;
      varying float vY; varying vec3 vN; varying vec3 vV;
      void main() {
        float edge = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);
        float a = uAmt * edge * smoothstep(0.0, 0.35, 1.0 - vY) * smoothstep(0.0, 0.25, vY);
        gl_FragColor = vec4(uColor * a, 1.0);
      }`,
  });
}

export class RingSet {
  group = new Group();
  key: SpotLight;
  rimA: SpotLight;
  rimB: SpotLight | null = null;
  pick: SpotLight;
  pickTarget = new Object3D();
  hemi: HemisphereLight;
  /** the lights' own intensities (the ring walks dim them from these) */
  base = { rimA: 0, rimB: 0, hemi: 0 };
  /** the spectators (one instanced draw) */
  crowd: Crowd;
  private geos: BufferGeometry[] = [];
  private mats: Material[] = [];
  private texs: Texture[] = [];

  constructor(quality: "high" | "mid", constrained: boolean) {
    const high = quality === "high";
    const H = RING.half;
    const add = (g: BufferGeometry, m: Material, opts: { cast?: boolean; receive?: boolean } = {}) => {
      const o = new Mesh(g, m);
      o.castShadow = !!opts.cast && high;
      o.receiveShadow = !!opts.receive && high;
      this.geos.push(g);
      if (!this.mats.includes(m)) this.mats.push(m);
      this.group.add(o);
      return o;
    };

    /* floor: dark lacquer that catches a little of the neon */
    const floorMat = envLevel(new MeshStandardMaterial({ color: ROOM.floor, roughness: 0.3, metalness: 0 }), 0.35);
    add(new PlaneGeometry(40, 40).rotateX(-Math.PI / 2).translate(0, -RING.apron, 0), floorMat);

    /* the canvas */
    const mt = matTexture(high ? 2048 : 1024);
    this.texs.push(mt);
    const matMat = envLevel(new MeshPhysicalMaterial({ map: mt, roughness: 0.8, sheen: 0.4, sheenRoughness: 0.6, sheenColor: new Color("#b08ae0") }), 0.12);
    add(new PlaneGeometry(2 * H + 0.1, 2 * H + 0.1).rotateX(-Math.PI / 2), matMat, { receive: true });

    /* apron: velvet box under the canvas */
    const apron = velvetMaterial(ROOM.velvet, "#b03a83");
    add(new BoxGeometry(2 * H + 0.12, RING.apron, 2 * H + 0.12).translate(0, -RING.apron / 2 - 0.001, 0), apron);

    /* brass: corner posts with collars and finials, the trim round the canvas edge */
    const brass = brassMaterial(0.16);
    const bparts: BufferGeometry[] = [];
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = sx * (H - 0.04);
        const z = sz * (H - 0.04);
        bparts.push(new CylinderGeometry(0.042, 0.048, RING.post + RING.apron, 28).translate(x, (RING.post - RING.apron) / 2, z));
        bparts.push(new SphereGeometry(0.068, 28, 18).translate(x, RING.post + 0.03, z));
        bparts.push(new CylinderGeometry(0.068, 0.068, 0.04, 28).translate(x, 0.02, z));
        bparts.push(new CylinderGeometry(0.058, 0.058, 0.03, 28).translate(x, RING.post - 0.04, z));
      }
    const t = 0.035;
    bparts.push(new BoxGeometry(2 * H + 0.16, t, t).translate(0, -0.012, H + 0.06));
    bparts.push(new BoxGeometry(2 * H + 0.16, t, t).translate(0, -0.012, -H - 0.06));
    bparts.push(new BoxGeometry(t, t, 2 * H + 0.16).translate(H + 0.06, -0.012, 0));
    bparts.push(new BoxGeometry(t, t, 2 * H + 0.16).translate(-H - 0.06, -0.012, 0));
    bparts.push(new BoxGeometry(2 * H + 0.16, 0.018, 0.018).translate(0, -RING.apron + 0.04, H + 0.065));
    add(merge(bparts), brass, { cast: true });

    /* ropes: satin, a gentle sag, on the far three sides */
    const ropeMat = envLevel(capSpec(
      new MeshPhysicalMaterial({ color: ROOM.rope, roughness: 0.34, clearcoat: 0.8, clearcoatRoughness: 0.15, sheen: 0.7, sheenColor: new Color("#ff9bd0"), sheenRoughness: 0.3 }),
      1.0,
    ), 0.45);
    const rparts: BufferGeometry[] = [];
    const P = H - 0.04;
    const sides: [Vector3, Vector3][] = [
      [new Vector3(-P, 0, -P), new Vector3(P, 0, -P)],
      [new Vector3(-P, 0, -P), new Vector3(-P, 0, P)],
      [new Vector3(P, 0, -P), new Vector3(P, 0, P)],
    ];
    for (const y of RING.ropes)
      for (const [a, b] of sides) {
        const pts = [0, 0.25, 0.5, 0.75, 1].map((u) => {
          const v = a.clone().lerp(b, u);
          v.y = y - Math.sin(u * Math.PI) * 0.025;
          return v;
        });
        rparts.push(new TubeGeometry(new CatmullRomCurve3(pts), 40, 0.02, 10, false));
      }
    add(merge(rparts), ropeMat, { cast: true });

    /* turnbuckle pads: magenta velvet cushions on each post, facing the ring */
    const pad = velvetMaterial(ROOM.pad, "#ff8ccf");
    const pparts: BufferGeometry[] = [];
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        if (sz > 0) {
          // the open side's posts carry a single tall pad
          const g = new RoundedBoxGeometry(0.15, 0.82, 0.15, 3, 0.05);
          g.rotateY(Math.PI / 4).translate(sx * (H - 0.04), 0.62, sz * (H - 0.04));
          pparts.push(g);
          continue;
        }
        for (const y of RING.ropes) {
          const g = new RoundedBoxGeometry(0.16, 0.17, 0.12, 3, 0.04);
          g.rotateY(Math.atan2(sx, sz) + Math.PI).translate(sx * (H - 0.1), y, sz * (H - 0.1));
          pparts.push(g);
        }
      }
    add(merge(pparts), pad, { cast: true });

    /* v0.6: "MONAD × SIMPCULT" rope sleeves (chog/ringbrand.ts: 1 draw call) */
    const brand = ringBrand(constrained);
    this.group.add(brand.group);
    this.geos.push(...brand.geos);
    this.mats.push(...brand.mats);
    this.texs.push(...brand.texs);

    /* the curtain: deep velvet in folds, an uplight glow at its foot */
    const ramp = rampTexture();
    this.texs.push(ramp);
    const R = 6.2;
    const curtain = new CylinderGeometry(R, R, 7.5, 260, 1, true, Math.PI - 1.45, 2.9);
    const cp = curtain.getAttribute("position");
    for (let i = 0; i < cp.count; i++) {
      const x = cp.getX(i);
      const z = cp.getZ(i);
      const a = Math.atan2(x, z);
      const f = 1 + 0.024 * Math.sin(a * 58) + 0.008 * Math.sin(a * 131 + 1.3);
      cp.setXYZ(i, x * f, cp.getY(i), z * f);
    }
    curtain.computeVertexNormals();
    curtain.translate(0, 3.75 - RING.apron, 0.6);
    const curtainMat = envLevel(new MeshPhysicalMaterial({
      color: "#2c0a22",
      roughness: 0.9,
      sheen: 1,
      sheenRoughness: 0.45,
      sheenColor: new Color("#ff6fb8"),
      emissive: new Color("#ffffff"),
      emissiveMap: ramp,
      emissiveIntensity: 0.32,
      side: DoubleSide,
    }), 0.06);
    add(curtain, curtainMat);

    /* the stands: black risers, a warm LED strip on each step's nose, and the crowd */
    {
      const S = STANDS;
      const floor = -RING.apron;
      const rr = (k: number) => S.r0 + k * S.dr;
      const ty = (k: number) => floor + k * S.rise;
      const prof: Vector2[] = [new Vector2(rr(1) - 0.31, floor)];
      for (let k = 1; k < S.rows; k++) prof.push(new Vector2(rr(k) - 0.31, ty(k)), new Vector2(k + 1 < S.rows ? rr(k + 1) - 0.31 : rr(k) + 0.45, ty(k)));
      const top = ty(S.rows - 1);
      prof.push(new Vector2(rr(S.rows - 1) + 0.45, top + 0.95), new Vector2(rr(S.rows - 1) + 0.55, top + 0.95), new Vector2(rr(S.rows - 1) + 0.55, floor));
      // the risers in two wings either side of the aisle, each cut end closed by its profile
      const cutA = Math.PI - AISLE.halfAngle;
      const cutB = Math.PI + AISLE.halfAngle;
      const wings: [number, number][] = [
        [S.from - 0.05, cutA],
        [cutB, S.to + 0.05],
      ];
      const lathe = (pts: Vector2[], a: number, b: number) => new LatheGeometry(pts, Math.max(8, Math.round(72 * ((b - a) / (S.to - S.from + 0.1)))), a, b - a);
      const shape = new Shape(prof.map((v) => new Vector2(v.x, v.y)));
      const cap = (phi: number) => {
        const g = new ShapeGeometry(shape);
        const p = g.getAttribute("position") as BufferAttribute;
        for (let i = 0; i < p.count; i++) {
          const r = p.getX(i);
          p.setXYZ(i, r * Math.sin(phi), p.getY(i), r * Math.cos(phi));
        }
        g.computeVertexNormals();
        return g;
      };
      const risers = merge([...wings.map(([a, b]) => lathe(prof, a, b)), cap(cutA), cap(cutB)]);
      const riserMat = new MeshStandardMaterial({ color: "#0d0b10", roughness: 0.82, metalness: 0.3, side: DoubleSide });
      add(risers, riserMat);
      const strips: BufferGeometry[] = [];
      for (const [a, b] of wings) {
        for (let k = 1; k < S.rows; k++) strips.push(lathe([new Vector2(rr(k) - 0.3, ty(k) + 0.006), new Vector2(rr(k) - 0.27, ty(k) + 0.006)], a + 0.01, b - 0.01));
        // a strip along the ringside floor too
        strips.push(lathe([new Vector2(rr(0) - 0.42, floor + 0.004), new Vector2(rr(0) - 0.39, floor + 0.004)], a + 0.01, b - 0.01));
      }
      add(merge(strips), new MeshBasicMaterial({ color: hdr(1.25, 0.55, 0.2), side: DoubleSide, fog: false }));

      const keep = high ? 1 : constrained ? 0.45 : 0.72;
      // nobody sits in the aisle, or in the way from its end to the ring steps
      const path = (x: number, z: number) => {
        const seg = (ax: number, az: number, bx: number, bz: number) => {
          const dx = bx - ax;
          const dz = bz - az;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
          return Math.hypot(x - ax - dx * t, z - az - dz * t);
        };
        return Math.min(...[-1, 1].map((sx) => Math.min(seg(0, AISLE.endZ, sx * STEPS.x, STEPS.z0 - 0.1), seg(sx * STEPS.x, STEPS.z0 - 0.1, sx * STEPS.x, STEPS.z1))));
      };
      const seats = arcSeats({ rows: Array.from({ length: S.rows }, (_, k) => ({ r: rr(k), y: ty(k) })), from: S.from, to: S.to, spacing: 0.4, scale: S.scale, seed: 4207, keep }).filter(
        (st) => Math.PI - Math.abs(Math.atan2(st.x, st.z)) > AISLE.halfAngle + 0.05 && path(st.x, st.z) > 0.55,
      );
      this.crowd = new Crowd({
        wardrobe: CHOG_TEES,
        seats,
        seed: 977,
        mix: [0.62, 0.18, 0.2],
        spill: { pos: [0, 2.2, 0.3], color: "#ffd2a8", intensity: 1.5, reach: 3.0 },
        ambient: ["#3a2a55", 0.22],
        rim: ["#ff5fc8", 0.35],
        flags: 0.05,
        phones: 0.28,
      });
      this.group.add(this.crowd.mesh);
    }

    /* neon: the apron's edge line, two tall bars on the curtain, the sign */
    const neonPink = new MeshBasicMaterial({ color: hdr(...ROOM.neonPink), fog: false });
    const neonLav = new MeshBasicMaterial({ color: hdr(...ROOM.neonLav), fog: false });
    const nparts: BufferGeometry[] = [];
    const ny = -RING.apron + 0.07;
    const NE = H + 0.075;
    nparts.push(new CylinderGeometry(0.011, 0.011, 2 * NE, 10).rotateZ(Math.PI / 2).translate(0, ny, NE));
    nparts.push(new CylinderGeometry(0.011, 0.011, 2 * NE, 10).rotateZ(Math.PI / 2).translate(0, ny, -NE));
    nparts.push(new CylinderGeometry(0.011, 0.011, 2 * NE, 10).rotateX(Math.PI / 2).translate(NE, ny, 0));
    nparts.push(new CylinderGeometry(0.011, 0.011, 2 * NE, 10).rotateX(Math.PI / 2).translate(-NE, ny, 0));
    // the walkway's edges, from the tunnel to the ring
    const walk = AISLE.endZ - AISLE.mouthZ;
    for (const sx of [-1, 1]) nparts.push(new CylinderGeometry(0.009, 0.009, walk, 8).rotateX(Math.PI / 2).translate(sx * (AISLE.halfWidth + 0.03), -RING.apron + 0.012, (AISLE.endZ + AISLE.mouthZ) / 2));
    add(merge(nparts), neonLav);
    const bars: BufferGeometry[] = [];
    for (const sx of [-1, 1]) bars.push(new CylinderGeometry(0.022, 0.022, 3.9, 12).translate(sx * 3.3, 1.45, -4.45));
    bars.push(new CylinderGeometry(0.016, 0.016, 6.6, 12).rotateZ(Math.PI / 2).translate(0, 3.38, -4.6));
    add(merge(bars), neonPink);

    // the sign over the big screen
    const signTex = neonSignTexture("Chog Fight");
    this.texs.push(signTex);
    const sign = new MeshBasicMaterial({ map: signTex, color: hdr(...ROOM.neonPink), transparent: true, depthWrite: false, fog: false });
    add(new PlaneGeometry(2.3, 0.575).translate(0, 3.0, -4.5), sign);

    /* haze in the key light's cone */
    if (!constrained) {
      const cone = new ConeGeometry(1.55, 5.2, 40, 1, true).translate(0, 2.6, 0);
      add(cone, hazeMaterial());
    }

    /* lights */
    const target = new Object3D();
    target.position.set(0, 0.45, 0);
    this.group.add(target, this.pickTarget);

    this.key = new SpotLight("#ffe4c6", 70, 0, 0.46, 0.75, 2);
    this.key.position.set(0.35, 5.2, 1.0);
    this.key.target = target;
    if (high) {
      this.key.castShadow = true;
      this.key.shadow.mapSize.set(1024, 1024);
      this.key.shadow.bias = -0.0002;
      this.key.shadow.normalBias = 0.02;
      this.key.shadow.radius = 4;
      this.key.shadow.camera.near = 3;
      this.key.shadow.camera.far = 7.5;
    }
    this.group.add(this.key);

    this.rimA = new SpotLight("#ff5fc8", high ? 34 : 30, 0, 0.6, 0.9, 2);
    this.rimA.position.set(-2.8, 2.5, -2.6);
    this.rimA.target = target;
    this.group.add(this.rimA);
    if (high) {
      this.rimB = new SpotLight("#8fb8ff", 26, 0, 0.6, 0.9, 2);
      this.rimB.position.set(2.9, 2.2, -2.5);
      this.rimB.target = target;
      this.group.add(this.rimB);
    }

    this.pick = new SpotLight("#ffc56b", 0, 0, 0.22, 0.8, 2);
    this.pick.position.set(0, 4.2, 2.4);
    this.pick.target = this.pickTarget;
    this.group.add(this.pick);

    this.hemi = new HemisphereLight("#6a4bb0", "#24091c", 0.16);
    this.group.add(this.hemi);
    this.base = { rimA: this.rimA.intensity, rimB: this.rimB?.intensity ?? 0, hemi: this.hemi.intensity };
  }

  dispose() {
    this.crowd.dispose();
    this.geos.forEach((g) => g.dispose());
    this.mats.forEach((m) => m.dispose());
    this.texs.forEach((t) => t.dispose());
    this.key.shadow.map?.dispose();
  }
}
