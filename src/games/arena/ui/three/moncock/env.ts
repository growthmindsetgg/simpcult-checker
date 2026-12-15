/**
 * The pit's reflection studio (3d-metal-material): a near-black plum room holding a few bright,
 * hard-edged things to mirror, prefiltered once with PMREM. The overhead lamp gives the gloves,
 * beak and brass a crisp top highlight; the pink neon ring and violet side cards give the
 * feathers and rails their coloured edges; a low warm card in front keeps faces readable.
 */
import { CircleGeometry, Color, DoubleSide, Mesh, MeshBasicMaterial, PMREMGenerator, PlaneGeometry, Scene, TorusGeometry, type Texture, type WebGLRenderer } from "three";

export function buildPitEnv(gl: WebGLRenderer): Texture {
  const scene = new Scene();
  scene.background = new Color().setRGB(0.028, 0.014, 0.04);
  const made: { dispose(): void }[] = [];
  const card = (geo: CircleGeometry | PlaneGeometry | TorusGeometry, rgb: [number, number, number], pos: [number, number, number], look: [number, number, number] = [0, 1, 0]) => {
    const mat = new MeshBasicMaterial({ color: new Color().setRGB(rgb[0], rgb[1], rgb[2]), side: DoubleSide });
    const m = new Mesh(geo, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.lookAt(look[0], look[1], look[2]);
    scene.add(m);
    made.push(geo, mat);
    return m;
  };
  // the hanging lamp: a warm disc overhead, plus its brighter bulb core
  card(new CircleGeometry(1.4, 40), [4.2, 3.3, 2.2], [0, 5.5, 0.4], [0, 0, 0]);
  card(new CircleGeometry(0.45, 24), [9, 7.4, 5.2], [0, 5.4, 0.4], [0, 0, 0]);
  // the pink neon ring around the pit base and a violet one high on the curtain
  const ring = card(new TorusGeometry(4.2, 0.16, 8, 96), [1.0, 0.18, 0.6], [0, 0.2, 0]);
  ring.rotation.set(Math.PI / 2, 0, 0);
  const ring2 = card(new TorusGeometry(6, 0.12, 8, 96), [0.45, 0.28, 1.1], [0, 3.6, 0]);
  ring2.rotation.set(Math.PI / 2, 0, 0);
  // warm gold practicals low on the curtain, so brass reads gold
  card(new PlaneGeometry(2.5, 1.2), [2.6, 1.75, 0.62], [-5.5, 1.2, -4.5], [0, 1, 0]);
  card(new PlaneGeometry(2.5, 1.2), [2.6, 1.75, 0.62], [5.5, 1.2, -4.5], [0, 1, 0]);
  // violet side cards and a cool kicker
  card(new PlaneGeometry(3, 4.5), [0.36, 0.22, 0.62], [-6.5, 2.2, 1.5], [0, 1, 0]);
  card(new PlaneGeometry(3, 4.5), [0.3, 0.42, 0.66], [6.5, 2.4, -1], [0, 1, 0]);
  // a low warm card on the camera side and a dim gold glow behind
  card(new PlaneGeometry(7, 2.2), [1.5, 1.05, 0.55], [0, 1.6, 7.5], [0, 1, 0]);
  card(new PlaneGeometry(9, 3), [0.42, 0.24, 0.09], [0, 1.2, -7.5], [0, 1, 0]);
  // the sand bounce
  const floor = card(new PlaneGeometry(20, 20), [0.16, 0.1, 0.05], [0, -3, 0], [0, 0, 0]);
  floor.lookAt(0, 0, 0);

  const pm = new PMREMGenerator(gl);
  const env = pm.fromScene(scene, 0.012).texture;
  pm.dispose();
  for (const d of made) d.dispose();
  return env;
}
