/**
 * The set: a small octagonal fighting pit in the casino's velvet back room. Packed sand with
 * real straw, a tufted plum velvet wall with gold studs, polished brass rails on brass posts,
 * a pink neon ring at the pit's foot, a wine velvet curtain all round with a violet neon line,
 * brass sconces, and one hanging brass lamp throwing a soft cone of light into the pit.
 *
 * Instanced wherever things repeat (straw, studs, posts, finials, sconce bulbs).
 */
import {
  AdditiveBlending,
  BackSide,
  CatmullRomCurve3,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  ShaderMaterial,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  BoxGeometry,
  CircleGeometry,
  BufferAttribute,
  LatheGeometry,
  type Texture,
} from "three";
import { Crowd, arcSeats } from "../crowd/crowd";
import { brass, neonColor } from "./materials";
import { Bag, merge, place, rng } from "./util";

export const PIT_R = 2.25; // corner radius of the octagon
export const WALL_H = 0.4;
export const RAIL_H = 0.66;
const SIDES = 8;
/** rotate the octagon so a flat side faces the camera */
const ROT = Math.PI / SIDES;

/**
 * The crowd stands: a packed standing room right up against the rail on the far side and the
 * flanks (the camera's side stays open), the back rows on stepped wooden risers. Angles as
 * atan2(x, z).
 */
export const TERRACE = { rows: 6, r0: 2.62, dr: 0.46, rise: 0.26, flat: 2, from: Math.PI * 0.55, to: Math.PI * 1.45, scale: 1.12 } as const;

export type PitTextures = { sandMap: Texture; sandBump: Texture; tuft: Texture; carpet: Texture };

const corner = (i: number, r: number) => {
  const a = ROT + (i / SIDES) * Math.PI * 2;
  return new Vector3(Math.sin(a) * r, 0, Math.cos(a) * r);
};

function octagonLoop(r: number, y: number) {
  // a rounded octagon: a closed Catmull-Rom through points either side of each corner
  const pts: Vector3[] = [];
  for (let i = 0; i < SIDES; i++) {
    const c = corner(i, r);
    const prev = corner(i - 1, r);
    const next = corner(i + 1, r);
    pts.push(c.clone().lerp(prev, 0.08).setY(y), c.clone().setY(y), c.clone().lerp(next, 0.08).setY(y));
  }
  return new CatmullRomCurve3(pts, true, "centripetal");
}

export function buildPit(tx: PitTextures, bag: Bag, opts: { quality: "high" | "mid"; constrained: boolean }) {
  const high = opts.quality === "high";
  const group = new Group();
  const r = rng(1234);

  // ── floor: sand inside, carpet outside ─────────────────────────────────────────────
  tx.sandMap.repeat.set(2.2, 2.2);
  tx.sandBump.repeat.set(2.2, 2.2);
  const sandMat = bag.add(new MeshStandardMaterial({ map: tx.sandMap, bumpMap: tx.sandBump, bumpScale: 1.4, roughness: 0.92, color: "#a88866" }));
  const sand = new Mesh(bag.add(new CircleGeometry(PIT_R, SIDES, ROT - Math.PI / 2)), sandMat);
  sand.rotation.x = -Math.PI / 2;
  sand.position.y = 0.002;
  sand.receiveShadow = high;
  group.add(sand);

  tx.carpet.repeat.set(14, 14);
  const carpetMat = bag.add(new MeshStandardMaterial({ map: tx.carpet, roughness: 0.78, color: "#9a7fa6" }));
  const carpet = new Mesh(bag.add(new CircleGeometry(16, 48)), carpetMat);
  carpet.rotation.x = -Math.PI / 2;
  carpet.receiveShadow = high;
  group.add(carpet);

  // ── straw: instanced stalks scattered on the sand ─────────────────────────────────
  const strawN = high ? 320 : opts.constrained ? 140 : 220;
  const strawGeo = bag.add(new CylinderGeometry(0.0055, 0.0055, 1, 5, 1));
  strawGeo.rotateZ(Math.PI / 2);
  const strawMat = bag.add(new MeshStandardMaterial({ color: "#ffffff", roughness: 0.55, metalness: 0 }));
  const straw = new InstancedMesh(strawGeo, strawMat, strawN);
  const dummy = new Object3D();
  const col = new Color();
  for (let i = 0; i < strawN; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * (PIT_R * 0.86);
    dummy.position.set(Math.cos(a) * d, 0.006 + r() * 0.01, Math.sin(a) * d);
    dummy.rotation.set((r() - 0.5) * 0.2, r() * Math.PI, (r() - 0.5) * 0.12);
    dummy.scale.set(0.08 + r() * 0.16, 1, 1);
    dummy.updateMatrix();
    straw.setMatrixAt(i, dummy.matrix);
    col.setRGB(0.78 + r() * 0.2, 0.58 + r() * 0.16, 0.24 + r() * 0.12);
    straw.setColorAt(i, col);
  }
  straw.receiveShadow = high;
  group.add(straw);
  bag.add({ dispose: () => straw.dispose() });

  // ── the wall: eight tufted velvet panels ───────────────────────────────────────────
  tx.tuft.repeat.set(3, 1);
  const velvet = bag.add(
    new MeshPhysicalMaterial({
      color: "#4a1460",
      roughness: 0.78,
      normalMap: tx.tuft,
      normalScale: new Vector2(0.9, 0.9),
      sheen: 1,
      sheenRoughness: 0.45,
      sheenColor: new Color("#e070c8"),
    }),
  );
  const apothem = PIT_R * Math.cos(Math.PI / SIDES);
  const side = 2 * PIT_R * Math.sin(Math.PI / SIDES);
  const panels = [];
  const studs: Vector3[] = [];
  for (let i = 0; i < SIDES; i++) {
    const a = (i / SIDES) * Math.PI * 2;
    const ax = Math.sin(a);
    const az = Math.cos(a);
    const T = 0.16;
    panels.push(place(new BoxGeometry(side + 0.02, WALL_H, T, 1, 1, 1), [ax * (apothem + T / 2), WALL_H / 2, az * (apothem + T / 2)], [0, a, 0]));
    // studs on the tuft buttons (3 across, lattice centres and corners on the inner face)
    for (let k = 0; k < 3; k++) {
      for (const [fx, fy] of [
        [(k + 0.5) / 3, 0.5],
      ]) {
        const lx = (fx - 0.5) * side;
        const ly = fy * WALL_H;
        // the inner face faces the pit centre
        studs.push(new Vector3(ax * (apothem - 0.005) + Math.cos(a) * lx, ly, az * (apothem - 0.005) - Math.sin(a) * lx));
      }
    }
  }
  const wallGeo = bag.add(merge(panels));
  const wall = new Mesh(wallGeo, velvet);
  wall.receiveShadow = high;
  group.add(wall);

  const gold = bag.add(brass(0.2, 0.95));
  const studMesh = new InstancedMesh(bag.add(new SphereGeometry(0.016, 12, 8)), gold, studs.length);
  studs.forEach((p, i) => {
    dummy.position.copy(p);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    studMesh.setMatrixAt(i, dummy.matrix);
  });
  group.add(studMesh);
  bag.add({ dispose: () => studMesh.dispose() });

  // ── brass: the cap rail on the wall, the top rail, posts and finials ────────────────
  const railMat = bag.add(brass(0.12));
  const railR = apothem + 0.08;
  const rails = merge([
    new TubeGeometry(octagonLoop(railR / Math.cos(Math.PI / SIDES), WALL_H + 0.015), 220, 0.034, 14, true),
    new TubeGeometry(octagonLoop(railR / Math.cos(Math.PI / SIDES), RAIL_H), 220, 0.026, 14, true),
  ]);
  bag.add(rails);
  const railMesh = new Mesh(rails, railMat);
  railMesh.castShadow = false;
  group.add(railMesh);

  const postGeo = bag.add(new CylinderGeometry(0.03, 0.036, RAIL_H + 0.02, 16));
  const posts = new InstancedMesh(postGeo, railMat, SIDES);
  const finials = new InstancedMesh(bag.add(new SphereGeometry(0.058, 24, 16)), railMat, SIDES);
  for (let i = 0; i < SIDES; i++) {
    const c = corner(i, railR / Math.cos(Math.PI / SIDES));
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.position.set(c.x, (RAIL_H + 0.02) / 2, c.z);
    dummy.updateMatrix();
    posts.setMatrixAt(i, dummy.matrix);
    dummy.position.set(c.x, RAIL_H + 0.05, c.z);
    dummy.updateMatrix();
    finials.setMatrixAt(i, dummy.matrix);
  }
  group.add(posts, finials);
  bag.add({ dispose: () => (posts.dispose(), finials.dispose()) });

  // ── neon: a pink ring at the foot of the wall, outside ──────────────────────────────
  const neonPink = bag.add(new MeshBasicMaterial({ color: neonColor("#ff3fae", 5.5), fog: false }));
  const neonRing = new Mesh(bag.add(new TubeGeometry(octagonLoop((apothem + 0.24) / Math.cos(Math.PI / SIDES), 0.035), 220, 0.018, 8, true)), neonPink);
  group.add(neonRing);

  // ── the back room: curtain, violet neon line, sconces ──────────────────────────────
  const CR = 7.2;
  const curtainGeo = bag.add(new CylinderGeometry(CR, CR, 6, 260, 1, true, Math.PI * 0.5, Math.PI));
  {
    const a = curtainGeo.attributes.position as BufferAttribute;
    for (let i = 0; i < a.count; i++) {
      const x = a.getX(i);
      const z = a.getZ(i);
      const th = Math.atan2(x, z);
      const k = 1 + (0.022 * Math.sin(th * 46) + 0.01 * Math.sin(th * 97 + 1.3)) ;
      a.setXYZ(i, x * k, a.getY(i), z * k);
    }
    curtainGeo.computeVertexNormals();
  }
  const curtainMat = bag.add(
    new MeshPhysicalMaterial({ color: "#3a0b30", roughness: 0.82, sheen: 1, sheenRoughness: 0.5, sheenColor: new Color("#c0408a"), side: BackSide }),
  );
  const curtain = new Mesh(curtainGeo, curtainMat);
  curtain.position.y = 3;
  group.add(curtain);

  const neonViolet = bag.add(new MeshBasicMaterial({ color: neonColor("#8b6bff", 5.2), fog: false }));
  const arc = (y: number, rr: number, from: number, to: number) => {
    const pts: Vector3[] = [];
    for (let i = 0; i <= 64; i++) {
      const th = from + ((to - from) * i) / 64;
      pts.push(new Vector3(Math.sin(th) * rr, y, Math.cos(th) * rr));
    }
    return new CatmullRomCurve3(pts);
  };
  const neonLines = new Mesh(
    bag.add(merge([new TubeGeometry(arc(1.58, CR - 0.35, Math.PI * 0.55, Math.PI * 1.45), 200, 0.022, 8), new TubeGeometry(arc(1.46, CR - 0.35, Math.PI * 0.62, Math.PI * 1.38), 200, 0.012, 8)])),
    neonViolet,
  );
  group.add(neonLines);

  // brass sconces on the curtain: a wall rod and a cup holding a warm bulb
  const sconceAngles = [Math.PI * 0.72, Math.PI * 0.88, Math.PI * 1.12, Math.PI * 1.28];
  const sconceGeo = bag.add(
    merge([
      place(new CylinderGeometry(0.018, 0.018, 0.42, 10), [0, -0.27, -0.06], [0, 0, 0]),
      place(new CylinderGeometry(0.018, 0.018, 0.1, 10), [0, -0.06, -0.03], [Math.PI / 2, 0, 0]),
      place(new CylinderGeometry(0.1, 0.045, 0.12, 20, 1, true), [0, 0, 0]),
      place(new SphereGeometry(0.045, 12, 8), [0, -0.07, 0]),
    ]),
  );
  sconceGeo.computeVertexNormals();
  const shadeBrass = bag.add(brass(0.18, 0.95));
  shadeBrass.side = DoubleSide;
  const plate = new InstancedMesh(sconceGeo, shadeBrass, sconceAngles.length);
  const bulbMat = bag.add(new MeshBasicMaterial({ color: neonColor("#ffb35c", 4.2), fog: false }));
  const bulbs = new InstancedMesh(bag.add(new SphereGeometry(0.07, 16, 12)), bulbMat, sconceAngles.length);
  sconceAngles.forEach((th, i) => {
    const rr = CR - 0.45;
    dummy.position.set(Math.sin(th) * rr, 1.06, Math.cos(th) * rr);
    // local −z (the wall rod) toward the curtain
    dummy.rotation.set(0, th + Math.PI, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    plate.setMatrixAt(i, dummy.matrix);
    dummy.position.y = 1.1;
    dummy.updateMatrix();
    bulbs.setMatrixAt(i, dummy.matrix);
  });
  group.add(plate, bulbs);
  bag.add({ dispose: () => (plate.dispose(), bulbs.dispose()) });

  // ── the crowd: standing room at the rail, risers behind ───────────────────────────
  const T = TERRACE;
  const tr = (k: number) => T.r0 + k * T.dr;
  const ty = (k: number) => Math.max(0, k - T.flat + 1) * T.rise;
  const prof: Vector2[] = [new Vector2(tr(T.flat - 1) + 0.25, 0)];
  for (let k = T.flat - 1; k < T.rows; k++) {
    const y = ty(k + 1 < T.rows ? k + 1 : k);
    if (k + 1 < T.rows) prof.push(new Vector2(tr(k) + 0.25, y), new Vector2(tr(k + 1) + 0.25, y));
  }
  const topY = ty(T.rows - 1);
  prof.push(new Vector2(tr(T.rows - 1) + 0.35, topY), new Vector2(tr(T.rows - 1) + 0.35, topY + 0.85), new Vector2(tr(T.rows - 1) + 0.45, topY + 0.85), new Vector2(tr(T.rows - 1) + 0.45, 0));
  const riserMat = bag.add(new MeshStandardMaterial({ color: "#160c12", roughness: 0.78, metalness: 0.05, side: DoubleSide }));
  const risers = new Mesh(bag.add(new LatheGeometry(prof, 64, T.from - 0.05, T.to - T.from + 0.1)), riserMat);
  group.add(risers);
  const keep = high ? 1 : opts.constrained ? 0.5 : 0.75;
  const seats = arcSeats({ rows: Array.from({ length: T.rows }, (_, k) => ({ r: tr(k), y: ty(k) })), from: T.from, to: T.to, spacing: 0.4, scale: T.scale, seed: 6113, keep, jitter: 0.6 });
  const crowd = bag.add(
    new Crowd({
      seats,
      seed: 3301,
      mix: [0.15, 0.65, 0.2],
      standing: true,
      spill: { pos: [0, 2.4, 0], color: "#ffcf9a", intensity: 1.1, reach: 2.8 },
      ambient: ["#3b2246", 0.24],
      rim: ["#9b7bff", 0.4],
      flags: 0.04,
      phones: 0.25,
    }),
  );
  group.add(crowd.mesh);

  // ── the hanging lamp and its light cone ───────────────────────────────────────────
  const LAMP_Y = 3.3;
  const shadeMat = bag.add(brass(0.22, 0.9));
  shadeMat.side = DoubleSide;
  const shade = new Mesh(bag.add(new ConeGeometry(0.55, 0.42, 40, 1, true)), shadeMat);
  shade.position.set(0, LAMP_Y + 0.12, 0);
  group.add(shade);
  const chain = new Mesh(bag.add(new CylinderGeometry(0.012, 0.012, 3, 6)), railMat);
  chain.position.set(0, LAMP_Y + 1.8, 0);
  group.add(chain);
  const lampBulb = new Mesh(bag.add(new SphereGeometry(0.11, 20, 14)), bag.add(new MeshBasicMaterial({ color: neonColor("#ffe2b0", 6), fog: false })));
  lampBulb.position.set(0, LAMP_Y - 0.02, 0);
  group.add(lampBulb);

  // a fake volumetric cone: additive, soft at the edges and fading toward the floor
  const beamGeo = bag.add(new CylinderGeometry(0.42, 2.1, LAMP_Y, 48, 1, true));
  const beamMat = bag.add(
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: { uColor: { value: new Color("#ffcf9a").multiplyScalar(high ? 0.16 : 0.13) } },
      vertexShader: /* glsl */ `
        varying float vY; varying vec3 vN; varying vec3 vV;
        void main() {
          vY = uv.y;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vY; varying vec3 vN; varying vec3 vV;
        void main() {
          float edge = abs(dot(normalize(vN), normalize(vV)));
          float soft = pow(edge, 1.6);
          float fade = smoothstep(0.0, 0.55, vY) * (0.55 + 0.45 * vY);
          gl_FragColor = vec4(uColor * soft * fade, 1.0);
        }`,
    }),
  );
  const beam = new Mesh(beamGeo, beamMat);
  beam.position.y = LAMP_Y / 2;
  group.add(beam);

  return { group, lampY: LAMP_Y, crowd };
}

/** the floor ring under each fighter: HP as a lit arc (centred on the front), the pick as a gold band */
export function hpRingMaterial(bag: Bag) {
  return bag.add(
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uColor: { value: new Color("#ff5fb0") },
        uFill: { value: 1 },
        uPick: { value: 0 },
        uFlash: { value: 0 },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vP;
        void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; uniform float uFill, uPick, uFlash, uTime;
        varying vec2 vP;
        float band(float r, float a, float b) {
          float w = fwidth(r) * 1.2;
          return smoothstep(a - w, a + w, r) * (1.0 - smoothstep(b - w, b + w, r));
        }
        void main() {
          float r = length(vP);
          float ang = abs(atan(vP.x, -vP.y)) / 3.14159265;
          float aw = fwidth(ang) * 1.5;
          float lit = 1.0 - smoothstep(uFill - aw, uFill + aw, ang);
          float hp = band(r, 0.50, 0.565);
          float track = hp * 0.12;
          float low = 1.0 - smoothstep(0.15, 0.35, uFill);
          vec3 c = mix(uColor, vec3(1.0, 0.15, 0.1), low * (0.6 + 0.4 * sin(uTime * 10.0)));
          vec3 col = c * (hp * lit * (1.5 + uFlash * 1.2) + track);
          float gold = band(r, 0.6, 0.625) * uPick;
          col += vec3(1.0, 0.6, 0.16) * 1.25 * gold;
          // a soft pool of the fighter's colour under the feet
          float pool = (1.0 - smoothstep(0.0, 0.5, r)) * 0.12;
          col += c * pool * (0.5 + 0.5 * uFill);
          float a = max(max(hp * max(lit, 0.25), gold), pool * 2.0);
          gl_FragColor = vec4(col, a);
        }`,
    }),
  );
}
