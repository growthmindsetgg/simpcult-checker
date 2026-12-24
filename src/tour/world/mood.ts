/**
 * The home page's own light on the rooms: the lamps turned down, so the signs, the screens and the
 * machines do the shining, the neon of its opening picture on a curtain behind Keone, and the house
 * lights out as long as the camera is there (hush.ts). The tour itself (Scene.tsx) has none of this.
 */
import { AdditiveBlending, BoxGeometry, type BufferAttribute, Color, Group, Mesh, MeshBasicMaterial, type PerspectiveCamera, PlaneGeometry, PointLight } from "three";
import { signTextures } from "@/casino/scene/textures";
import { damp } from "../glide";
import { AT, HALL } from "../plan";
import { SEAT_X } from "../stands";
import { clamp } from "../view";
import { hallLight } from "./build";
import { makeHush } from "./hush";
import { Builder, type V3 } from "./kit";
import type { World } from "./world";

/**
 * The neon of the old scene (casino/scene/Sign.tsx) hangs further back than this hall is deep, and
 * is seen from a little further round. This is where it has to hang here, and how large it has to
 * be (width, height), to be at the same place in the opening picture.
 */
const SIGN: V3 = [SEAT_X + 0.67, 2.882, HALL.z0 + 0.4];
const SIZE = [0.825, 0.88] as const;
/** the pool of light: between Keone and his machine */
const POOL: V3 = [SEAT_X, 1.05, AT.slots.z + 0.2];
/** the share of the way to the next place after which the house lights are all up, and how far they lag (seconds) */
const UP = 0.7;
const FADE = 0.45;
/** as bright as on the slot page (casino/scene/Sign.tsx): only the tube itself is over the bloom's threshold */
const TUBE = 3.4;
const HAZE = 1.1;

/** what is left of the lamps' light: less green than red and blue, so what goes dark goes plum */
const LOW = { matte: new Color(0.6, 0.42, 0.62), gloss: new Color(0.8, 0.66, 0.84), floor: new Color(0.62, 0.46, 0.68) };

/** starts with the house lights out */
export function makeMood(world: World, camera: PerspectiveCamera) {
  const root = new Group();
  root.name = "mood";
  const { mat, keep } = world;
  mat.matte.color.copy(LOW.matte);
  mat.gloss.color.copy(LOW.gloss);
  world.root.traverse((o) => {
    const m = o as Mesh;
    if (m.material !== mat.floor) return;
    const c = m.geometry.getAttribute("color") as BufferAttribute;
    for (let i = 0; i < c.count; i++) c.setXYZ(i, c.getX(i) * LOW.floor.r, c.getY(i) * LOW.floor.g, c.getZ(i) * LOW.floor.b);
    c.needsUpdate = true;
  });

  /* the curtain, in front of a pilaster and up to the next, with the sign's light on its folds */
  const light = hallLight();
  const b = new Builder({ ...light, lamps: [...light.lamps, { a: [SIGN[0] - 0.8, SIGN[1], SIGN[2] + 0.35], b: [SIGN[0] + 0.8, SIGN[1], SIGN[2] + 0.35], color: "#ff3fae", power: 2.6, reach: 0.7 }] });
  b.drape([3.9, 0.02, HALL.z0 + 0.24], [6.56, 0, 0], HALL.h - 0.7, "#6a1a78", 24, 0.1);
  const cloth = b.geometry("matte");
  if (cloth) root.add(new Mesh(keep(cloth), mat.matte));

  /* the neon */
  const tex = signTextures();
  const place = (m: Mesh, x: number, y: number, z: number) => {
    m.position.set(SIGN[0] + x * SIZE[0], SIGN[1] + y * SIZE[1], SIGN[2] + z);
    m.scale.set(SIZE[0], SIZE[1], 1);
    root.add(m);
  };
  const pane = (w: number, aspect: number, x: number, y: number, map: MeshBasicMaterial["map"], tube: boolean) => {
    const m = keep(new MeshBasicMaterial({ map, transparent: true, depthWrite: false, fog: false, toneMapped: !tube, ...(tube ? {} : { blending: AdditiveBlending }) }));
    m.color.setScalar(tube ? TUBE : HAZE);
    const mesh = new Mesh(keep(new PlaneGeometry(w, w / aspect)), m);
    mesh.renderOrder = tube ? 8 : 7;
    place(mesh, x, y, tube ? 0.004 : 0);
  };
  for (const tube of [false, true]) {
    const layer = tube ? "core" : "halo";
    pane(2.5, tex.aspectWord, 0, 0.16, tex.word[layer], tube);
    pane(2.05, tex.aspectSub, 0.06, -0.5, tex.sub[layer], tube);
  }
  const brass = keep(new MeshBasicMaterial({ color: "#8a6531" }));
  place(new Mesh(keep(new BoxGeometry(2.3, 0.022, 0.02)), brass), 0, -0.7, -0.03);
  for (const x of [-0.95, 0.95]) place(new Mesh(keep(new BoxGeometry(0.012, 2.25, 0.01)), brass), x, 0.42, -0.03);
  const spill = new PointLight("#ff3fae", 6, 6, 2);
  spill.position.set(SIGN[0], SIGN[1] - 0.5, SIGN[2] + 0.9);
  root.add(spill);

  // before the sign is hung: that one stays on
  const hush = makeHush(world.root, camera, [mat.glow, mat.neon, mat.signs, mat.halo, mat.screen, mat.board, mat.gallery, mat.monitors], POOL, SIGN);
  hush.value = 1;
  world.root.add(root);
  let v = 0;
  return {
    /** once a frame: `out` is how far the camera is from the machines (0 to 1), `cut`: no fading */
    update(dt: number, out: number, cut: boolean) {
      const k = clamp(out / UP, 0, 1);
      const to = 1 - k * k * (3 - 2 * k);
      if (cut) hush.value = to;
      else [hush.value, v] = damp(hush.value, v, to, FADE, 2.5, dt);
      if (to === 0 && hush.value < 0.002) hush.value = 0;
    },
    dispose() {
      // shared pictures: this only frees the graphics card's copy, the next scene that uses them uploads them again
      for (const t of [tex.word, tex.sub]) for (const l of [t.core, t.halo]) l.dispose();
    },
  };
}
