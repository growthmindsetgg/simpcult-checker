/**
 * The whole place put together: the baked rooms, the floor and its mirror, and the few things that
 * move on their own (the wheel, the museum's cards, the projector's light). Everything here is plain
 * three.js; React only mounts it, tells it the time and throws it away.
 */
import {
  AdditiveBlending,
  Box3,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  DynamicDrawUsage,
  Frustum,
  Group,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  BackSide,
  Vector3,
  type Material,
  type Object3D,
  type PerspectiveCamera,
  type WebGLRenderer,
} from "three";
import { AT, HALL, MUSEUM, MUSEUM_WAY, OBSTACLES, OFFICE, OFFICE_WAY, PLINTHS, STREET_DOOR, WINDOW, plinth, roomAt } from "../plan";
import type { OfficeMode } from "../hours";
import { ROULETTE_TURN, WHEEL, buildHall, buildMuseum, buildOffice, hallLight } from "./build";
import { BUCKETS, type Builder, baker, roundedRect } from "./kit";
import { makeEnv, makeMaterials } from "./materials";
import { buildStreet } from "./street";
import { CARD_ASPECT, CARD_COLS, CARD_ROWS, type Textures, signUv } from "./textures";

export type WorldOptions = {
  /** real shadows and more leaves on the tree */
  high: boolean;
  /** a phone: the mirror under the floor carries only what shines */
  lean: boolean;
  mode: OfficeMode;
  /** the visitor asked for less motion */
  still: boolean;
};
export type World = ReturnType<typeof makeWorld>;

/** the pictures' atlases a Builder may use, by the name of their material */
const ATLASES = ["signs", "neon", "halo", "gallery", "monitors", "board", "art"] as const;

export function makeWorld(gl: WebGLRenderer, tex: Textures, o: WorldOptions) {
  const root = new Group();
  const env = makeEnv(gl);
  const mat = makeMaterials(tex, env.texture);
  const trash: { dispose(): void }[] = [env, mat];
  const keep = <T extends { dispose(): void }>(t: T) => (trash.push(t), t);

  /* the baked rooms */
  const stand = (b: Builder, name: string) => {
    const g = new Group();
    g.name = name;
    for (const k of BUCKETS) {
      const geo = b.geometry(k);
      if (geo) g.add(new Mesh(keep(geo), mat[k]));
    }
    for (const a of ATLASES) {
      const geo = b.quadGeometry(a);
      if (!geo) continue;
      const m = new Mesh(keep(geo), mat[a]);
      if (a === "neon" || a === "halo") m.renderOrder = 6;
      g.add(m);
    }
    for (const c of g.children) c.matrixAutoUpdate = false;
    root.add(g);
    return g;
  };
  const hall = stand(buildHall(), "hall");
  const office = stand(buildOffice(o.mode), "office");
  const museum = stand(buildMuseum(), "museum");
  const street = stand(buildStreet(), "street");

  /* the board and the big screen: flat pictures of their own, each from a canvas that changes */
  const flat = (m: Material, w: number, h: number, at: Vector3, ry: number, bright: number) => {
    const geo = keep(new PlaneGeometry(w, h));
    geo.setAttribute("color", new BufferAttribute(new Float32Array(12).fill(bright), 3));
    const mesh = new Mesh(geo, m);
    mesh.position.copy(at);
    mesh.rotation.y = ry;
    hall.add(mesh);
    return mesh;
  };
  const board = flat(mat.board, AT.board.w, AT.board.h, new Vector3(AT.board.x + 0.03, AT.board.y, AT.board.z), Math.PI / 2, 1);
  flat(mat.screen, AT.screen.w, AT.screen.h, new Vector3(AT.screen.x, AT.screen.y, AT.screen.z + 0.06), 0, 1.3);

  /* the floor, and the room again upside down under it */
  const floor = new Mesh(keep(hallFloor(o.lean ? 60 : 88)), mat.floor);
  root.add(floor);
  const mirror = new Group();
  mirror.name = "mirror";
  mirror.scale.y = -1;
  for (const c of hall.children) {
    const m = c as Mesh;
    if (o.lean && (m.material === mat.gloss || m.material === mat.brass)) continue;
    const copy = new Mesh(m.geometry, m.material);
    copy.position.copy(m.position);
    copy.rotation.copy(m.rotation);
    copy.renderOrder = m.renderOrder ? -1 : 0;
    mirror.add(copy);
  }
  root.add(mirror);
  const onFloor = (id: "rug" | "medallion", x: number, z: number, r: number, bright: number, tint: Color) => {
    const [u0, v0, u1, v1] = signUv(id);
    const geo = keep(new CircleGeometry(r, 64));
    const uv = geo.getAttribute("uv");
    const col = new Float32Array(uv.count * 3);
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, u0 + uv.getX(i) * (u1 - u0), v0 + uv.getY(i) * (v1 - v0));
      col.set([tint.r * bright, tint.g * bright, tint.b * bright], i * 3);
    }
    geo.setAttribute("color", new BufferAttribute(col, 3));
    const m = new Mesh(geo, mat.shade);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.006, z);
    m.renderOrder = 2;
    root.add(m);
    return m;
  };
  const medallion = onFloor("medallion", 0, 0.6, 1.75, 0.82, new Color("#e9dcff"));
  const rug = onFloor("rug", AT.rug.x, AT.rug.z, 2.25, 0.9, new Color("#ffe6f6"));

  /* soft shadows under everything that stands on a floor */
  const [su0, sv0, su1, sv1] = signUv("shadow");
  const blobGeo = keep(new PlaneGeometry(1, 1));
  blobGeo.rotateX(-Math.PI / 2);
  const buv = blobGeo.getAttribute("uv");
  for (let i = 0; i < buv.count; i++) buv.setXY(i, su0 + buv.getX(i) * (su1 - su0), sv0 + buv.getY(i) * (sv1 - sv0));
  blobGeo.setAttribute("color", new BufferAttribute(new Float32Array(12).fill(1), 3));
  const standing = OBSTACLES.map((q) => ("r" in q ? { x: q.x, z: q.z, w: q.r * 2.5, d: q.r * 2.5 } : { x: (q.x0 + q.x1) / 2, z: (q.z0 + q.z1) / 2, w: (q.x1 - q.x0) * 1.3, d: (q.z1 - q.z0) * 1.3 }));
  const MOVERS = 24;
  const blobs = new InstancedMesh(blobGeo, mat.shade, standing.length + MOVERS);
  blobs.instanceMatrix.setUsage(DynamicDrawUsage);
  blobs.frustumCulled = false;
  blobs.renderOrder = 3;
  const m4 = new Matrix4();
  standing.forEach((s, i) => blobs.setMatrixAt(i, m4.makeScale(s.w, 1, s.d).setPosition(s.x, 0.012, s.z)));
  for (let i = 0; i < MOVERS; i++) blobs.setMatrixAt(standing.length + i, m4.makeScale(0, 0, 0));
  root.add(blobs);
  /** a mover's shadow: `h` is how far off the floor it is */
  const shadow = (i: number, x: number, z: number, size: number, h = 0) => {
    const s = size * (1 + h * 0.5);
    blobs.setMatrixAt(standing.length + i, m4.makeScale(s, 1, s).setPosition(x, 0.014, z));
    blobs.instanceMatrix.needsUpdate = true;
  };

  /* the wheel */
  const wheel = wheelMesh(mat.signs);
  keep(wheel.geometry);
  const wheelStand = new Group();
  wheelStand.position.set(AT.roulette.x, 0, AT.roulette.z);
  wheelStand.rotation.y = ROULETTE_TURN;
  wheel.position.set(WHEEL.x, WHEEL.y - 0.02, 0);
  wheelStand.add(wheel);
  root.add(wheelStand);

  /* the museum's cards */
  const cards = cardMesh(tex, env.texture);
  keep(cards.geometry);
  keep(cards.material as Material);
  root.add(cards);

  /* the sky over the street, and the projector's beam */
  const sky = new Mesh(keep(new SphereGeometry(60, 24, 14)), keep(skyMaterial()));
  sky.position.set(0, 0, 10);
  sky.renderOrder = -5;
  root.add(sky);
  const beam = new Mesh(keep(beamGeometry()), keep(beamMaterial()));
  beam.renderOrder = 8;
  root.add(beam);

  /* lamps for the brass, the lacquer and the figures */
  const hemi = new HemisphereLight("#cfc0ff", "#5a2a66", 1.5);
  const key = new DirectionalLight("#ffe2b8", 1.9);
  key.position.set(3, 9, 5);
  const rim = new DirectionalLight("#a08bff", 1.1);
  rim.position.set(-6, 5, -8);
  root.add(hemi, key, key.target, rim, rim.target);

  /*
   * The rooms only meet at two doorways and the street only at the window, so what lies behind an
   * opening that isn't in the picture isn't drawn. That keeps a phone at about half of the plan.
   */
  const inHall = [hall, floor, mirror, medallion, rug, wheelStand, beam];
  const frustum = new Frustum();
  const view = new Matrix4();
  const ways = {
    office: new Box3(new Vector3(OFFICE.x1 - 0.6, 0, OFFICE_WAY.z0), new Vector3(HALL.x0 + 0.6, OFFICE_WAY.h, OFFICE_WAY.z1)),
    museum: new Box3(new Vector3(HALL.x1 - 0.6, 0, MUSEUM_WAY.z0), new Vector3(MUSEUM.x0 + 0.6, MUSEUM_WAY.h, MUSEUM_WAY.z1)),
    street: new Box3(new Vector3(WINDOW.x0 - 0.4, 0, HALL.z1 - 0.2), new Vector3(STREET_DOOR.x1 + 0.4, HALL.h, HALL.z1 + 0.6)),
  };
  const cull = (cam: PerspectiveCamera) => {
    cam.updateMatrixWorld();
    frustum.setFromProjectionMatrix(view.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const see = (k: keyof typeof ways) => frustum.intersectsBox(ways[k]);
    const here = roomAt(cam.position.x);
    const h = here === "hall" || see(here);
    for (const x of inHall) x.visible = h;
    office.visible = here === "office" || (h && see("office"));
    museum.visible = cards.visible = here === "museum" || (h && see("museum"));
    street.visible = sky.visible = h && see("street");
  };

  const q = new Quaternion();
  const Y = new Vector3(0, 1, 0);
  const at = new Vector3();
  const one = new Vector3(1, 1, 1);
  let t = 0;
  const turnCards = (viewer: Vector3) => {
    for (let i = 0; i < PLINTHS; i++) {
      const p = plinth(i, PLINTHS);
      // mostly facing whoever looks, swinging slowly from side to side: the picture is never lost
      const face = Math.atan2(viewer.x - p.x, viewer.z - p.z);
      const swing = o.still ? 0 : Math.sin(t * 0.55 + i * 1.3) * 0.62;
      q.setFromAxisAngle(Y, face + swing);
      at.set(p.x, 1.62 + (o.still ? 0 : Math.sin(t * 0.9 + i * 0.8) * 0.035), p.z);
      cards.setMatrixAt(i, m4.compose(at, q, one));
    }
    cards.instanceMatrix.needsUpdate = true;
  };

  return {
    /** everyone walking the floor, for the animals to keep out from under (people.ts fills it) */
    about: [] as { x: number; z: number }[],
    root,
    mat,
    env: env.texture,
    keep,
    board,
    shadow,
    rooms: { hall, office, museum, street },
    update(dt: number, cam: PerspectiveCamera) {
      const viewer = cam.position;
      cull(cam);
      t += dt;
      if (!o.still) wheel.rotation.y += dt * 0.5;
      // the museum only turns while somebody can see it
      if (museum.visible) turnCards(viewer);
      (beam.material as ShaderMaterial).uniforms.uT.value = t;
    },
    start(viewer: Vector3) {
      turnCards(viewer);
    },
    dispose() {
      root.traverse((x: Object3D) => {
        if ((x as InstancedMesh).isInstancedMesh) (x as InstancedMesh).dispose();
      });
      for (const d of trash) d.dispose();
      root.clear();
    },
  };
}

/** the marble, a grid fine enough for the lamps' pools to show in it */
function hallFloor(nx: number): BufferGeometry {
  const nz = Math.round((nx * 8) / 11);
  const g = new PlaneGeometry(HALL.x1 - HALL.x0, HALL.z1 - HALL.z0, nx, nz);
  g.rotateX(-Math.PI / 2);
  const pos = g.getAttribute("position");
  const col = new Float32Array(pos.count * 3);
  const bake = baker(hallLight());
  const p = new Vector3();
  const n = new Vector3(0, 1, 0);
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i);
    bake(p, n, out);
    col.set(out, i * 3);
  }
  g.setAttribute("color", new BufferAttribute(col, 3));
  g.deleteAttribute("normal");
  g.deleteAttribute("uv");
  return g;
}

function wheelMesh(m: Material): Mesh {
  const [u0, v0, u1, v1] = signUv("wheel");
  // a shallow dish: pockets low, the cone rising to the spindle
  const rings: [number, number][] = [[0.02, 0.05], [0.14, 0.02], [0.24, -0.012], [0.3, -0.012], [0.38, 0.012]];
  const seg = 64;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  rings.forEach(([r, y], j) => {
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
      const k = (r / 0.38) * 0.5;
      uv.push(u0 + (0.5 + Math.cos(a) * k) * (u1 - u0), v0 + (0.5 - Math.sin(a) * k) * (v1 - v0));
      if (j && i < seg) {
        const w = seg + 1;
        const b = (j - 1) * w + i;
        idx.push(b, b + 1, b + w + 1, b, b + w + 1, b + w);
      }
    }
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute("color", new BufferAttribute(new Float32Array(pos.length).fill(0.95), 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return new Mesh(g, m);
}

/** the cards: thick rounded slabs, a picture on both faces, brass at the edge */
function cardMesh(tex: Textures, env: import("three").Texture): InstancedMesh {
  const w = 0.66;
  const h = w * CARD_ASPECT;
  const outline = roundedRect(w, h, 0.045).getPoints(5);
  const d = 0.018;
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const edge: number[] = [];
  const idx: number[] = [];
  for (const side of [1, -1]) {
    const base = pos.length / 3;
    pos.push(0, 0, side * d);
    nor.push(0, 0, side);
    uv.push(0.5, 0.5);
    edge.push(0);
    for (const p of outline) {
      pos.push(p.x, p.y, side * d);
      nor.push(0, 0, side);
      uv.push(side > 0 ? p.x / w + 0.5 : 0.5 - p.x / w, p.y / h + 0.5);
      edge.push(0);
    }
    for (let i = 1; i < outline.length; i++) idx.push(base, side > 0 ? base + i : base + i + 1, side > 0 ? base + i + 1 : base + i);
  }
  const base = pos.length / 3;
  outline.forEach((p, i) => {
    const l = Math.hypot(p.x, p.y) || 1;
    for (const side of [1, -1]) {
      pos.push(p.x * 1.004, p.y * 1.004, side * d);
      nor.push(p.x / l, p.y / l, 0);
      uv.push(0, 0);
      edge.push(1);
    }
    if (i) {
      const a = base + (i - 1) * 2;
      idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
    }
  });
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("normal", new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
  g.setAttribute("aEdge", new BufferAttribute(new Float32Array(edge), 1));
  g.setIndex(idx);
  const cell = new Float32Array(PLINTHS * 2);
  for (let i = 0; i < PLINTHS; i++) cell.set([(i % CARD_COLS) / CARD_COLS, 1 - (Math.floor(i / CARD_COLS) + 1) / CARD_ROWS], i * 2);
  g.setAttribute("aCell", new InstancedBufferAttribute(cell, 2));
  const m = new MeshStandardMaterial({ map: tex.cards, roughness: 0.28, metalness: 0, envMap: env, envMapIntensity: 0.55, side: DoubleSide });
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 aCell;\nattribute float aEdge;\nvarying float vEdge;")
      .replace("#include <uv_vertex>", `#include <uv_vertex>\n  vMapUv = aCell + uv * vec2(${(1 / CARD_COLS).toFixed(5)}, ${(1 / CARD_ROWS).toFixed(5)});\n  vEdge = aEdge;`);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vEdge;")
      .replace("#include <map_fragment>", "#include <map_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.72, 0.36), vEdge);")
      // lit from inside a little: the pictures must read in a dark room
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * mix(0.52, 0.25, vEdge);")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vEdge;");
  };
  const mesh = new InstancedMesh(g, m, PLINTHS);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.frustumCulled = false;
  return mesh;
}

function skyMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      varying vec3 vP;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main() {
        float y = clamp(vP.y, 0.0, 1.0);
        vec3 c = mix(vec3(0.34, 0.12, 0.42), vec3(0.055, 0.03, 0.2), smoothstep(0.0, 0.42, y));
        // the moon, with its own mist
        vec3 m = normalize(vec3(0.12, 0.62, 0.78));
        float d = distance(vP, m);
        c += vec3(1.0, 0.94, 0.86) * smoothstep(0.052, 0.047, d) * 1.4 + vec3(0.42, 0.34, 0.8) * exp(-d * 7.0) * 0.55;
        // stars: one small round point in a few of the cells, and none near the roofs
        vec2 q = vec2(atan(vP.x, vP.z), vP.y) * 58.0;
        vec2 g = floor(q);
        float r = h(g);
        vec2 at = vec2(0.3) + 0.4 * vec2(h(g + 7.1), h(g + 3.7));
        float s = step(0.965, r) * smoothstep(0.085, 0.02, distance(fract(q), at)) * smoothstep(0.16, 0.4, y);
        c += vec3(0.9, 0.88, 1.0) * s * (0.35 + 14.0 * (r - 0.965));
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** four soft sheets from the projector's lens to the corners of the screen */
function beamGeometry(): BufferGeometry {
  const lens = new Vector3(0, 4.32, -2.55);
  const { x, y, z, w, h } = AT.screen;
  const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => new Vector3(x + (a * w) / 2, y + (b * h) / 2, z + 0.1));
  const pos: number[] = [];
  const k: number[] = [];
  for (let i = 0; i < 4; i++) {
    for (const [p, v] of [[lens, 1], [c[i], 0], [c[(i + 1) % 4], 0]] as const) {
      pos.push(p.x, p.y, p.z);
      k.push(v);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute("aK", new BufferAttribute(new Float32Array(k), 1));
  return g;
}
function beamMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: { uT: { value: 0 } },
    vertexShader: "attribute float aK; varying float vK; varying vec3 vP; void main(){ vK = aK; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform float uT;
      varying float vK;
      varying vec3 vP;
      void main() {
        float dust = 0.8 + 0.2 * sin(vP.x * 9.0 + uT * 0.4) * sin(vP.y * 11.0 - uT * 0.3);
        gl_FragColor = vec4(vec3(0.42, 0.34, 0.75) * dust * (0.02 + 0.16 * vK * vK), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
