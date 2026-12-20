import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TEE_CELLS, TEE_SHADE, pickTee, teeSeats, type TeeBrand } from "../ui/three/crowd/tees";
import { capBandGeometry } from "../ui/three/molandak/character";
import { CAP_BAND_COPIES } from "../ui/three/molandak/textures";
import { BAND, headbandGeometry } from "../ui/three/moncock/rooster";
import { HEADBAND_TEMPLE } from "../ui/three/moncock/textures";

/**
 * v0.6 brand dressing in the 3D scenes (ring-3d): the crowds' printed tees, the Moncock SIMPCULT
 * headband and the Derby's SIMPCULT cap band. Pure data and geometry, no WebGL.
 */

const BRANDS: TeeBrand[] = ["monad", "chog", "simp", "crashmarket", "nadfun"];

describe("crowd tees", () => {
  it("give every brand a fifth of the crowd", () => {
    for (const b of BRANDS) {
      const share = TEE_CELLS.filter((c) => c.brand === b).reduce((s, c) => s + c.weight, 0);
      assert.ok(Math.abs(share - 0.2) < 1e-9, `${b} share ${share}`);
    }
    assert.equal(pickTee(0), 0);
    assert.equal(pickTee(0.999999), TEE_CELLS.length - 1);
  });

  it("are a pure function of the seed, with every brand in every crowd", () => {
    for (const seed of [977, 3301, 6113, 12345]) {
      const a = teeSeats(seed, 400);
      const b = teeSeats(seed, 400);
      assert.deepEqual(a, b);
      const counts = new Map<TeeBrand, number>();
      for (const k of a.cell) {
        assert.ok(k >= 0 && k < TEE_CELLS.length, `seed ${seed}: cell ${k}`);
        const brand = TEE_CELLS[k].brand;
        counts.set(brand, (counts.get(brand) ?? 0) + 1);
      }
      for (const brand of BRANDS) {
        const n = counts.get(brand) ?? 0;
        assert.ok(n >= 40 && n <= 120, `seed ${seed}: ${brand} on ${n} of 400`);
      }
      for (const s of a.shade) assert.ok(s >= TEE_SHADE[0] && s <= TEE_SHADE[1]);
    }
    assert.notDeepEqual(teeSeats(1, 200).cell, teeSeats(2, 200).cell);
  });

  it("honour the share (own clothes are −1), the first seats unchanged by the crowd's size", () => {
    assert.ok(teeSeats(7, 300, 0).cell.every((k) => k === -1));
    assert.ok(teeSeats(7, 300, 1).cell.every((k) => k >= 0));
    // a smaller crowd (a weaker tier) is a prefix of the full one
    assert.deepEqual(Array.from(teeSeats(42, 120).cell), Array.from(teeSeats(42, 400).cell).slice(0, 120));
  });
});

describe("the Moncock SIMPCULT headband", () => {
  const g = headbandGeometry();
  const pos = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const cols = BAND.cols + 1;
  // the head ball (radius 0.3 scaled 0.9, 1, 0.98)
  const inHead = (x: number, y: number, z: number) => (x / 0.27) ** 2 + (y / 0.3) ** 2 + (z / 0.294) ** 2;

  it("stands off the feathers all round (its two outer rows)", () => {
    for (const row of [1, 2])
      for (let i = 0; i < cols; i++) {
        const k = row * cols + i;
        assert.ok(inHead(pos.getX(k), pos.getY(k), pos.getZ(k)) > 1.02, `row ${row} col ${i} sinks into the head`);
      }
  });

  it("puts the forehead at u = 0.5 and SIMPCULT on the temples the cameras see", () => {
    const at = (u: number) => {
      const i = Math.round(u * BAND.cols);
      const k = cols + i;
      assert.ok(Math.abs(uv.getX(k) - i / BAND.cols) < 1e-6);
      return { x: pos.getX(k), z: pos.getZ(k), phi: Math.atan2(pos.getX(k), pos.getZ(k)) };
    };
    assert.ok(Math.abs(at(0.5).phi) < 0.05, "u 0.5 is not the forehead");
    // the fighters stand side-on, turned ~25° toward the camera: it sees each head ~65° off its front
    for (const s of [-1, 1]) {
      const p = at(0.5 + s * HEADBAND_TEMPLE);
      assert.equal(Math.sign(p.x), s, "u grows toward +x (left to right seen from the front)");
      assert.ok(Math.abs(Math.abs(p.phi) - (65 * Math.PI) / 180) < (25 * Math.PI) / 180, `temple copy at ${((p.phi * 180) / Math.PI).toFixed(0)}°`);
    }
  });
});

describe("the Derby SIMPCULT cap band", () => {
  const g = capBandGeometry();
  const pos = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const CAP = [0.1, 0.178, 0];

  it("stays inside the quills' cap clearance (0.112 from the cap's centre), so no quill spears it", () => {
    for (let k = 0; k < pos.count; k++) {
      const d = Math.hypot(pos.getX(k) - CAP[0], pos.getY(k) - CAP[1], pos.getZ(k) - CAP[2]);
      assert.ok(d < 0.112, `vertex ${k} at ${d.toFixed(4)}`);
    }
  });

  it("reads left to right from both flanks and over the peak", () => {
    const N = Math.round(1 / (uv.getX(1) - uv.getX(0)));
    const dir = (u: number) => {
      const k = N + 1 + Math.round(u * N); // the band's lower outer row
      return [pos.getX(k) - CAP[0], pos.getZ(k) - CAP[2]];
    };
    const [front, right, left] = CAP_BAND_COPIES.map((u) => dir(u)).sort((a, b) => b[0] - a[0]);
    assert.ok(front[0] > 0, "a copy over the peak (+x)");
    assert.ok(Math.max(right[1], left[1]) > 0 && Math.min(right[1], left[1]) < 0, "a copy on each flank");
    // u = 0.25 is the +z flank: seen from +z, +x (the head) is on the right, and u falls toward it
    assert.ok(dir(0.25)[1] > 0 && dir(0.75)[1] < 0);
    assert.ok(dir(0.2)[0] < dir(0.3)[0], "u runs clockwise from above");
  });
});
