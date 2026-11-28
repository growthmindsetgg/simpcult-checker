import { ExtrudeGeometry, Shape } from "three";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * drei's <RoundedBox> geometry (the same extruded rounded rect, bevel and creased normals), built
 * once per size and shared. drei builds it in a layout effect on every mount with three-stdlib's
 * string-hashed toCreasedNormals: ~0.9 s of the cabinet's mount on a laptop at full speed for its
 * eleven boxes, all inside the one React commit that froze the page when 3D was switched on.
 * three's own toCreasedNormals does the same sums over typed arrays, and the cache makes a second
 * mount (3D off, then on again) free. The geometries are never disposed: a dozen small buffers.
 */
const EPS = 0.00001;
const cache = new Map<string, ExtrudeGeometry>();

function shape(width: number, height: number, radius0: number) {
  const s = new Shape();
  const radius = radius0 - EPS;
  s.absarc(EPS, EPS, EPS, -Math.PI / 2, -Math.PI, true);
  s.absarc(EPS, height - radius * 2, EPS, Math.PI, Math.PI / 2, true);
  s.absarc(width - radius * 2, height - radius * 2, EPS, Math.PI / 2, 0, true);
  s.absarc(width - radius * 2, EPS, EPS, 0, -Math.PI / 2, true);
  return s;
}

/** drei RoundedBox defaults: steps 1, smoothness 4, bevelSegments 4, creaseAngle 0.4 */
export function roundedBox(
  [width, height, depth]: readonly [number, number, number],
  radius = 0.05,
  smoothness = 4,
): ExtrudeGeometry {
  const key = `${width}|${height}|${depth}|${radius}|${smoothness}`;
  let g = cache.get(key);
  if (!g) {
    g = new ExtrudeGeometry(shape(width, height, radius), {
      depth: depth - radius * 2,
      bevelEnabled: true,
      bevelSegments: 4 * 2,
      steps: 1,
      bevelSize: radius - EPS,
      bevelThickness: radius,
      curveSegments: smoothness,
    });
    g.center();
    toCreasedNormals(g, 0.4);
    cache.set(key, g);
  }
  return g;
}
