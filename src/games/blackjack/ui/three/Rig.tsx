"use client";
/**
 * The camera: framed from the player's seat, solved per aspect so the play
 * area (shoe to discard, tray to your chips) fits the band between the page
 * header and the HUD, on a 16:10 desktop or a phone in portrait. A
 * trauma-based shake (game-feel: trauma², summed sines, decays in real time)
 * answers a blackjack, a win or a bust; reduced motion turns it off.
 */
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { FX_EVENT, type TableFx } from "../scene";
import { DEALER } from "./dealerMoves";
import { SIGN_X } from "./Table";

const BOX = { x: 0.74, z0: -0.62, z1: 0.52, y1: 0.08 };
/** the dealer's sign stands taller than the rest; framed by its top edge only */
const SIGN = new THREE.Vector3(SIGN_X, 0.27, -0.62);
/**
 * The dealer's head (crown and temples, leaning in a little): framed too, but it may rise into the
 * header band, up to HEAD_TOP of the canvas height from its top edge (behind the empty middle of
 * the header), so she costs the felt as little as possible. The table box keeps its own band.
 */
const CROWN_Y = DEALER.floorY + 1.43 * DEALER.scale;
const HEAD = [new THREE.Vector3(0, CROWN_Y, DEALER.z + 0.05), new THREE.Vector3(0.2, CROWN_Y - 0.16, DEALER.z + 0.05), new THREE.Vector3(-0.2, CROWN_Y - 0.16, DEALER.z + 0.05)];
const HEAD_TOP = { wide: 0.02, phone: 0.06 };
const TRAUMA: Record<TableFx["kind"], number> = { blackjack: 0.5, win: 0.2, bust: 0.28, push: 0, lose: 0 };

type Frame = { pos: THREE.Vector3; target: THREE.Vector3; fov: number; shiftY: number };

type Band = { top: number; bottom: number; /** the dealer's head may rise to here (fraction of the height from the top); default HEAD_TOP */ headTop?: number };

/**
 * Where the HUD starts and the header ends, as fractions of the canvas height. The dealer's head
 * may rise behind the header only where the header is empty above her (the middle of a wide one):
 * when the main nav's links reach over the canvas's middle column (a laptop-width window), her head
 * stays below the header instead, so no link sits on her face.
 */
function bands(canvas: HTMLElement): Band {
  const r = canvas.getBoundingClientRect();
  const hud = document.querySelector<HTMLElement>("[data-bj-hud]");
  const hudTop = hud ? hud.getBoundingClientRect().top : r.bottom - r.height * 0.25;
  const bottom = Math.min(0.6, Math.max(0.12, (r.bottom - hudTop) / r.height));
  const top = r.width < 640 ? 0.15 : 0.1;
  const band: Band = { top, bottom };
  const header = document.querySelector<HTMLElement>("header nav[aria-label='main']");
  if (header && r.height > 0) {
    const h = header.getBoundingClientRect();
    const mid = r.left + r.width / 2;
    const half = r.width * 0.09;
    const overHead = h.width > 0 && h.left < mid + half && h.right > mid - half && h.bottom > r.top;
    if (overHead) band.headTop = Math.min(top, Math.max(0, (h.bottom - r.top) / r.height + 0.01));
  }
  return band;
}

const corners = (() => {
  const out: THREE.Vector3[] = [];
  for (const x of [-BOX.x, BOX.x]) for (const z of [BOX.z0, BOX.z1]) for (const y of [0, BOX.y1]) out.push(new THREE.Vector3(x, y, z));
  out.push(SIGN);
  return out;
})();

export function solveFrame(aspect: number, band: Band): Frame {
  const a = THREE.MathUtils.clamp((aspect - 0.5) / (1.6 - 0.5), 0, 1);
  const pitch = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(62, 36, a));
  const fov = THREE.MathUtils.lerp(38, 30, a);
  const target = new THREE.Vector3(0, 0, 0.0);
  const dir = new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch));
  const freeH = 1 - band.top - band.bottom; // fraction of the height the table may use
  const headTop = band.headTop ?? (aspect < 0.8 ? HEAD_TOP.phone : HEAD_TOP.wide);
  const bandMidNdc = 1 - 2 * band.top - freeH; // NDC of the free band's centre
  const cam = new THREE.PerspectiveCamera(fov, aspect, 0.05, 40);
  let lo = 0.6;
  let hi = 8;
  let ext = { y0: 0, y1: 0 };
  for (let i = 0; i < 28; i++) {
    const d = (lo + hi) / 2;
    cam.position.copy(target).addScaledVector(dir, d);
    cam.lookAt(target);
    cam.updateMatrixWorld();
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const c of corners) {
      const p = c.clone().project(cam);
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y);
      y1 = Math.max(y1, p.y);
    }
    const fitsW = x1 - x0 <= 2 * 0.96;
    const fitsH = y1 - y0 <= 2 * freeH * 0.97;
    // the head, after the shift that centres the box in the band, stays under HEAD_TOP
    let yh = -Infinity;
    for (const c of HEAD) {
      const p = c.clone().project(cam);
      yh = Math.max(yh, p.y);
      x0 = Math.min(x0, p.x);
      x1 = Math.max(x1, p.x);
    }
    const fitsHead = yh - ((y0 + y1) / 2 - bandMidNdc) <= 1 - 2 * headTop && x1 - x0 <= 2 * 0.96;
    ext = { y0, y1 };
    if (fitsW && fitsH && fitsHead) hi = d;
    else lo = d;
  }
  // shift the projection so the box's middle sits in the middle of the free band
  const boxMid = (ext.y0 + ext.y1) / 2; // NDC
  const shiftY = (boxMid - bandMidNdc) / 2; // as a fraction of the height (setViewOffset y is in px, + moves the view down)
  return { pos: target.clone().addScaledVector(dir, hi), target, fov, shiftY };
}

/** the lens for a solved frame: field of view, and the shift that centres the table in the free band */
function applyLens(camera: THREE.PerspectiveCamera, f: Frame, w: number, h: number) {
  camera.fov = f.fov;
  camera.near = 0.05;
  camera.far = 30;
  camera.setViewOffset(w, h, 0, -f.shiftY * h, w, h);
  camera.updateProjectionMatrix();
}

/** the seat, plus a slow breath and the shake */
function place(camera: THREE.Camera, f: Frame, t: number, sway: number, shake: number) {
  camera.position.set(
    f.pos.x + Math.sin(t * 0.21) * 0.006 * sway + shake * 0.014 * Math.sin(t * 51),
    f.pos.y + Math.sin(t * 0.17) * 0.004 * sway + shake * 0.01 * Math.sin(t * 69),
    f.pos.z,
  );
  camera.lookAt(f.target);
  if (shake > 0) camera.rotateZ(shake * 0.006 * Math.sin(t * 33));
}

export function Rig({ reducedMotion }: { reducedMotion: boolean }) {
  const get = useThree((s) => s.get);
  const size = useThree((s) => s.size);
  const frame = useRef<Frame | null>(null);
  const trauma = useRef(0);
  const clock = useRef(0);

  useEffect(() => {
    const { camera: cam, gl } = get();
    const camera = cam as THREE.PerspectiveCamera;
    const solve = () => {
      const f = solveFrame(size.width / Math.max(1, size.height), bands(gl.domElement));
      frame.current = f;
      applyLens(camera, f, size.width, size.height);
    };
    solve();
    // the HUD changes height as the game moves between betting and playing
    const hud = document.querySelector("[data-bj-hud]");
    const ro = hud ? new ResizeObserver(solve) : null;
    if (hud) ro!.observe(hud);
    return () => ro?.disconnect();
  }, [get, size.width, size.height]);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<TableFx>).detail;
      if (reducedMotion || d.hand !== -1) return;
      trauma.current = Math.min(1, trauma.current + TRAUMA[d.kind]);
    };
    window.addEventListener(FX_EVENT, on);
    return () => window.removeEventListener(FX_EVENT, on);
  }, [reducedMotion]);

  useFrame(({ camera }, delta) => {
    const f = frame.current;
    if (!f) return;
    const dt = Math.min(delta, 0.1);
    clock.current += dt;
    const t = clock.current;
    trauma.current = Math.max(0, trauma.current - 1.4 * dt);
    const shake = trauma.current * trauma.current;
    // a slow breath so the room never looks frozen (none with reduced motion)
    place(camera, f, t, reducedMotion ? 0 : 1, shake);
  });
  return null;
}
