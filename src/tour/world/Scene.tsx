"use client";
/**
 * The 3D side of /tour. React mounts one canvas; everything in it is built and moved by plain
 * three.js (world.ts, people.ts, mons.ts), one object with an update() each.
 *
 * It draws only while it is on screen and the tab is in front, and it frees everything it made
 * when the page goes.
 */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState, type RefObject } from "react";
import { NeutralToneMapping, type PerspectiveCamera, type WebGLRenderer } from "three";
import { Post } from "@/games/roulette/ui/three/Post";
import type { OfficeMode } from "../hours";
import { MAP } from "../plan";
import { hear, tour } from "../store";
import { takeControls } from "./control";
import { makeMarks } from "./marks";
import { makeMons } from "./mons";
import { makePeople } from "./people";
import { Player } from "./Player";
import { stillSpots } from "./spots";
import type { Slide } from "../slides";
import { makeTextures } from "./textures";
import { makeWorld } from "./world";

export type SceneProps = {
  quality: "high" | "mid";
  mobile: boolean;
  /** Save-Data: start at a lower resolution */
  lean: boolean;
  still: boolean;
  mode: OfficeMode;
  running: boolean;
  /** how much of the picture the site's bar (top) and the tour's card (bottom) cover, in css pixels */
  top: number;
  bottom: number;
  /** what the projector shows, one after the other */
  slides: readonly Slide[];
  stage: RefObject<HTMLElement | null>;
  tag: RefObject<HTMLElement | null>;
  /** the visitor's own marker on the little map */
  you: RefObject<HTMLElement | null>;
  onLeave: () => void;
  onLost: () => void;
};

/** seconds a slide stays up */
const SLIDE = 5;

/** where the visitor stands and looks, on the little map */
function mark(el: HTMLElement | null, at: { x: number; z: number }, yaw: number) {
  if (el) el.style.transform = `translate(${((at.x - MAP.x0) * MAP.k).toFixed(1)}px, ${((at.z - MAP.z0) * MAP.k).toFixed(1)}px) rotate(${(-yaw).toFixed(3)}rad)`;
}

export default function Scene(p: SceneProps) {
  const high = p.quality === "high" && !p.mobile;
  const [dpr, setDpr] = useState(() => Math.min(window.devicePixelRatio || 1, p.lean ? 1 : high ? 2 : 1.5));
  return (
    <Canvas
      dpr={dpr}
      frameloop={p.running ? "always" : "never"}
      gl={{ antialias: !high, alpha: false, stencil: false, powerPreference: "high-performance", toneMapping: NeutralToneMapping }}
      camera={{ fov: 60, near: 0.08, far: 90, position: [0, 1.62, 6.9] }}
      onCreated={({ gl }) => {
        gl.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
      }}
      aria-hidden
    >
      <Rooms {...p} high={high} slower={() => setDpr((d) => Math.max(0.75, d * 0.8))} />
      {high && <Post quality="high" constrained={false} />}
    </Canvas>
  );
}

/** everything in the canvas, made once */
function build(gl: WebGLRenderer, cam: PerspectiveCamera, o: { high: boolean; mobile: boolean; still: boolean; mode: OfficeMode }) {
  const tex = makeTextures(o.mobile ? 4 : 8);
  const world = makeWorld(gl, tex, { high: o.high, lean: !o.high, mode: o.mode, still: o.still });
  const people = makePeople(world, tex, { mode: o.mode, still: o.still, twin: o.high });
  const mons = makeMons(world, tex, { still: o.still, twin: o.high });
  const marks = makeMarks();
  world.root.add(marks.group);
  const player = new Player(cam, o.still);
  return { tex, world, people, mons, marks, player, spots: [...stillSpots(), ...people.spots, ...mons.spots] };
}
type Live = ReturnType<typeof build> & { hands: ReturnType<typeof takeControls> };

function Rooms({ high, mobile, still, mode, running, top, bottom, slides, stage, tag, you, onLeave, onLost, slower }: SceneProps & { high: boolean; slower: () => void }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const live = useRef<Live | null>(null);
  // read by handlers and the frame loop, which outlive a render
  const now = useRef({ running, slides, onLeave, onLost, slower });
  useEffect(() => {
    now.current = { running, slides, onLeave, onLost, slower };
  });

  useEffect(() => {
    const l = build(gl, camera, { high, mobile, still, mode });
    scene.add(l.world.root);
    l.player.go(tour.get().stop ?? tour.get().last, true);
    l.world.start(camera.position);
    l.people.start(camera.position);
    const hands = takeControls({
      canvas: gl.domElement,
      stage: stage.current ?? gl.domElement,
      tag: tag.current,
      cam: camera,
      player: l.player,
      marks: l.marks,
      spots: l.spots,
      hoverBoard: l.tex.hoverBoard,
      poke: (who, i) => (who === "crew" ? l.people : l.mons).poke(i),
      leave: () => now.current.onLeave(),
      awake: () => now.current.running,
    });
    live.current = { ...l, hands };
    l.tex.want.founders();
    l.tex.want.gallery();
    l.tex.want.cards();
    const off = hear((m) => {
      if (m.kind === "poke") (m.who === "crew" ? l.people : l.mons).poke(m.i);
      if (m.kind !== "react") return;
      l.people.react(m.emoji);
      l.mons.react(m.emoji);
    });
    const lost = () => now.current.onLost();
    gl.domElement.addEventListener("webglcontextlost", lost);
    tour.set({ ready: true });
    // a hook for the checks in development: numbers, and a way to jump about
    if (process.env.NODE_ENV !== "production") Object.assign(window, { __tour: { gl, scene, camera, tour, ...l } });
    return () => {
      gl.domElement.removeEventListener("webglcontextlost", lost);
      off();
      hands.dispose();
      live.current = null;
      scene.remove(l.world.root);
      l.marks.dispose();
      l.people.dispose();
      l.mons.dispose();
      l.world.dispose();
      l.tex.dispose();
      tour.set({ ready: false });
    };
  }, [gl, scene, camera, high, mobile, still, mode, stage, tag]);

  useEffect(() => {
    live.current?.player.size(size.width, size.height, top, bottom);
  }, [size, top, bottom, high, mobile, still, mode]);

  const reel = useRef({ i: 0, t: 0, on: null as Slide | null });
  const pace = useRef({ t: 0, n: 0, slow: 0 });
  useFrame((_, dt) => {
    const l = live.current;
    if (!l) return;
    const d = Math.min(dt, 0.05);
    l.hands.update(d);
    l.player.update(d);
    l.world.update(d, camera);
    l.people.update(d, camera.position, l.player.goal, l.world.rooms.office.visible);
    l.mons.update(d, camera.position);
    mark(you.current, camera.position, l.player.yaw);

    // the projector: the next slide every five seconds, drawn only when somebody can see it
    const r = reel.current;
    const list = now.current.slides;
    r.t += d;
    if (list.length && Math.abs(camera.position.x) < 11.4 && (r.t > SLIDE || list[r.i % list.length] !== r.on)) {
      if (r.t > SLIDE) r.i++;
      r.i %= list.length;
      r.t = 0;
      r.on = list[r.i];
      l.tex.show(r.on, r.i, list.length);
    }

    // a device that can't keep up gets fewer pixels, never fewer things
    const p = pace.current;
    if (dt < 0.25) {
      p.t += dt;
      p.n++;
    }
    if (p.t > 2) {
      p.slow = p.t / p.n > 0.028 ? p.slow + 1 : 0;
      p.t = p.n = 0;
      if (p.slow > 1) {
        p.slow = 0;
        now.current.slower();
      }
    }
  });
  return null;
}
