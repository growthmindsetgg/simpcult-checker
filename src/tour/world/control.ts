/**
 * The visitor's hands: drag to look, tap to walk or to open something, the keys to go about on foot.
 * The page keeps its own scrolling: the wheel is never taken, and an up-and-down swipe on a phone
 * belongs to the browser (the canvas says `touch-action: pan-y`; the browser then cancels our
 * pointer, which ends the drag here).
 */
import { Raycaster, Vector2, Vector3, type PerspectiveCamera } from "three";
import { HALL } from "../plan";
import { goTo, hear, tour, turnBoard } from "../store";
import { nearestFree } from "../walk";
import type { makeMarks } from "./marks";
import type { Player } from "./Player";
import { type Hit, type Mark, type Spot, boardIndex, findSpot, pick } from "./spots";

type Deps = {
  canvas: HTMLElement;
  /** the focusable stage round the canvas: the arrow keys work while it has the focus */
  stage: HTMLElement;
  /** the little sign over whatever is pointed at */
  tag: HTMLElement | null;
  cam: PerspectiveCamera;
  player: Player;
  marks: ReturnType<typeof makeMarks>;
  spots: readonly Spot[];
  hoverBoard(i: number): void;
  poke(who: "crew" | "mon", i: number): void;
  leave(): void;
  /** false while the stage is off screen: the keys belong to the page then */
  awake(): boolean;
};

/** how far a press may wander and still be a tap: a finger rolls a lot further than a mouse does */
const DRAG = { mouse: 6, touch: 14 } as const;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function takeControls(d: Deps) {
  const { canvas, stage, cam, player, marks, spots } = d;
  const caster = new Raycaster();
  const ndc = new Vector2();
  const v = new Vector3();
  let box = canvas.getBoundingClientRect();
  /** where the mouse is over the canvas, or null */
  let mouse: { x: number; y: number } | null = null;
  let fresh = false;
  let wait = 0;
  let drag: { id: number; x: number; y: number; far: boolean; touch: boolean; at: number } | null = null;
  /** the light was put on by the pointer here, not by a button on the page */
  let mine = false;

  const at = (x: number, y: number): Hit => {
    box = canvas.getBoundingClientRect();
    ndc.set(((x - box.left) / box.width) * 2 - 1, 1 - ((y - box.top) / box.height) * 2);
    caster.setFromCamera(ndc, cam);
    return pick(caster.ray, spots);
  };
  const light = (id: string | null) => {
    if (id || mine) tour.set({ hover: id });
    mine = Boolean(id);
  };

  const act = (s: Spot) => {
    const a = s.act;
    if ("open" in a) tour.set({ open: a.open });
    else if ("go" in a) goTo(a.go);
    else if ("turn" in a) turnBoard();
    else if ("poke" in a) d.poke(a.who, a.poke);
    else d.leave();
  };

  const down = (e: PointerEvent) => {
    if (e.button || drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, far: false, touch: e.pointerType !== "mouse", at: e.timeStamp };
    player.coast(false);
    // a focus set by a script looks like the keyboard's to the browser: no ring until a key is pressed
    stage.dataset.pointer = "";
    stage.focus({ preventScroll: true });
    if (drag.touch) {
      const h = at(e.clientX, e.clientY);
      light(h && "spot" in h ? h.spot.id : null);
    }
  };
  const move = (e: PointerEvent) => {
    if (!drag) {
      if (e.pointerType === "mouse") {
        mouse = { x: e.clientX, y: e.clientY };
        fresh = true;
      }
      return;
    }
    if (e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.far) {
      if (Math.hypot(dx, dy) < (drag.touch ? DRAG.touch : DRAG.mouse)) return;
      drag.far = true;
      light(null);
      canvas.style.cursor = "grabbing";
      try {
        canvas.setPointerCapture(e.pointerId); // a drag may run off the canvas
      } catch {}
    }
    // the world sticks to the pointer: one picture height is one field of view
    const k = (cam.fov * Math.PI) / 180 / Math.max(1, box.height);
    player.look(dx * k, dy * k);
    drag.x = e.clientX;
    drag.y = e.clientY;
    drag.at = e.timeStamp;
  };
  const up = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    const was = drag;
    drag = null;
    canvas.style.cursor = "";
    if (was.far) {
      // still moving when it was let go: it coasts
      player.coast(e.timeStamp - was.at < 60);
      mouse = was.touch ? null : { x: e.clientX, y: e.clientY };
      fresh = true;
      return;
    }
    const h = at(e.clientX, e.clientY);
    if (was.touch) light(null);
    if (!h) return;
    if ("spot" in h) return act(h.spot);
    const p = h.floor.x < HALL.x0 ? h.floor : nearestFree(h.floor);
    const to = p && player.walkTo(p);
    if (!to) return;
    marks.tap(to.x, to.z);
    tour.set({ stop: null });
  };
  const cancel = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    canvas.style.cursor = "";
    player.coast(false);
    light(null);
  };
  const out = () => {
    mouse = null;
    if (!drag) light(null);
    canvas.style.cursor = "";
  };

  /* keys: WASD anywhere on the page while the stage is in view, the arrows only once it has the focus */
  const held = new Set<string>();
  const WALK: Record<string, [number, number]> = { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  const TURN: Record<string, number> = { ArrowLeft: 1, ArrowRight: -1 };
  const keydown = (e: KeyboardEvent) => {
    delete stage.dataset.pointer;
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || !d.awake() || tour.get().open) return;
    if (!(e.code in WALK) && !(e.code in TURN)) return;
    const arrow = e.code.startsWith("Arrow");
    if (arrow && document.activeElement !== stage) return;
    if (!arrow && document.querySelector('[aria-modal="true"]')) return;
    if (arrow) e.preventDefault();
    held.add(e.code);
    player.push.fast = e.shiftKey;
    if (e.code in WALK) tour.set({ stop: null });
  };
  const keyup = (e: KeyboardEvent) => {
    held.delete(e.code);
    player.push.fast = e.shiftKey;
  };
  const drop = () => held.clear();

  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", cancel);
  canvas.addEventListener("pointerleave", out);
  window.addEventListener("keydown", keydown);
  window.addEventListener("keyup", keyup);
  window.addEventListener("blur", drop);
  const off = hear((m) => {
    if (m.kind === "go") player.go(m.stop);
  });

  /* the little sign */
  let named: Spot | null = null;
  let half = 0;
  let high = 0;
  const sign = (s: Spot | null) => {
    const el = d.tag;
    if (!el) return;
    if (s !== named) {
      named = s;
      if (s) {
        el.children[0].textContent = s.label;
        el.children[1].textContent = s.hint;
        half = el.offsetWidth / 2;
        high = el.offsetHeight;
      }
    }
    if (!s) {
      el.dataset.on = "false";
      return;
    }
    const m: Mark = s.mark;
    if (m.kind === "rect") v.set(m.x, m.y + m.h / 2 + 0.06, m.z);
    else v.set(m.x, s.box[4] + 0.1, m.z);
    v.project(cam);
    if (v.z > 1) {
      el.dataset.on = "false";
      return;
    }
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const x = Math.min(w - half - 8, Math.max(half + 8, ((v.x + 1) / 2) * w));
    const y = Math.min(h - 8, Math.max(high + 126, ((1 - v.y) / 2) * h));
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
    el.dataset.on = "true";
  };

  return {
    update(dt: number) {
      let x = 0;
      let z = 0;
      let turning = 0;
      for (const k of held) {
        if (k in WALK) {
          x += WALK[k][0];
          z += WALK[k][1];
        } else turning += TURN[k];
      }
      if (tour.get().open) x = z = turning = 0;
      player.push.x = Math.sign(x);
      player.push.z = Math.sign(z);
      if (turning) {
        player.look(turning * dt * 1.9, 0);
        player.coast(false);
      }
      // what the mouse is on: looked up when it moves, and now and then since the crowd walks by itself
      wait -= dt;
      if (mouse && !drag && (fresh || wait <= 0) && !tour.get().open) {
        fresh = false;
        wait = 0.12;
        const h = at(mouse.x, mouse.y);
        light(h && "spot" in h ? h.spot.id : null);
        canvas.style.cursor = h ? ("spot" in h ? "pointer" : "") : "grab";
      }
      const id = tour.get().hover;
      const s = id ? findSpot(id, spots) : null;
      d.hoverBoard(id ? boardIndex(id) : -1);
      marks.set(s?.mark ?? null);
      marks.update(dt);
      sign(s);
    },
    dispose() {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", cancel);
      canvas.removeEventListener("pointerleave", out);
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      window.removeEventListener("blur", drop);
      off();
      if (d.tag) d.tag.dataset.on = "false";
    },
  };
}
