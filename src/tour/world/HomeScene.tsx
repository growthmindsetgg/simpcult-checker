"use client";
/**
 * The casino behind the home page's first screen: the tour's rooms (the same builders as Scene.tsx),
 * with Keone at one of the machines and a camera that glides instead of walking (Glider.ts). The
 * page moves the camera (`drive`); nothing in here listens to the mouse, the keys or the wheel.
 *
 * It is made ready in slices behind the last picture of the page's own scene, and the first frame is
 * drawn only when everything is there, so `onReady` means "fade me in".
 */
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState } from "react";
import { NeutralToneMapping, type PerspectiveCamera } from "three";
import { Post } from "@/games/roulette/ui/three/Post";
import { useFeed } from "../feed";
import type { OfficeMode } from "../hours";
import type { Frame } from "../view";
import { Glider } from "./Glider";
import { makeMons } from "./mons";
import { makeMood } from "./mood";
import { makePeople } from "./people";
import { type Sitter, makeSitter } from "./sitter";
import { type Textures, makeTextures } from "./textures";
import { newPace, newReel, tooSlow, turnReel } from "./upkeep";
import { moment, warmUp, watchScroll } from "./warm";
import { type World, makeWorld } from "./world";

export type HomeProps = {
  quality: "high" | "mid";
  mobile: boolean;
  /** reduced motion: nobody walks about, and the camera only ever cuts */
  still: boolean;
  mode: OfficeMode;
  running: boolean;
  /** how much of the picture's edges the page's own words cover, in css pixels */
  cover: Omit<Frame, "w" | "h">;
  /** once a frame (seconds), before anything else: moves the camera */
  drive: (camera: Glider, dt: number) => void;
  onReady: () => void;
  onLost: () => void;
};

export default function HomeScene(p: HomeProps) {
  const high = p.quality === "high" && !p.mobile;
  const [dpr, setDpr] = useState(() => Math.min(window.devicePixelRatio || 1, high ? 2 : 1.5));
  const [made, setMade] = useState(false);
  return (
    <Canvas
      dpr={dpr}
      frameloop={p.running && made ? "always" : "never"}
      gl={{ antialias: !high, alpha: false, stencil: false, powerPreference: "high-performance", toneMapping: NeutralToneMapping }}
      camera={{ fov: 60, near: 0.08, far: 90, position: [6, 1.62, -3.5] }}
      onCreated={({ gl }) => {
        gl.debug.checkShaderErrors = process.env.NODE_ENV !== "production";
      }}
      // the page around it has the links and the clicks
      style={{ pointerEvents: "none" }}
      aria-hidden
    >
      <Rooms {...p} high={high} onMade={() => setMade(true)} slower={() => setDpr((d) => Math.max(0.75, d * 0.8))} />
      {high && <Post quality="high" constrained={false} />}
    </Canvas>
  );
}

type Live = { tex: Textures; world: World; people: ReturnType<typeof makePeople>; mons: ReturnType<typeof makeMons>; keone: Sitter; mood: ReturnType<typeof makeMood>; glider: Glider };

function Rooms({ high, mobile, still, mode, cover, drive, onReady, onLost, onMade, slower }: HomeProps & { high: boolean; onMade: () => void; slower: () => void }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const { slides } = useFeed();
  const live = useRef<Live | null>(null);
  // read by the frame loop and the long way up, which outlive a render
  const now = useRef({ slides, size, cover, drive, onReady, onLost, onMade, slower });
  useEffect(() => {
    now.current = { slides, size, cover, drive, onReady, onLost, onMade, slower };
  });

  useEffect(() => {
    let dead = false;
    const made: { dispose(): void }[] = [];
    const keep = <T extends { dispose(): void }>(t: T) => (made.push(t), t);
    const unwatch = watchScroll();
    const build = async () => {
      const o = { mode, still, twin: high };
      await moment();
      if (dead) return;
      const tex = keep(makeTextures(mobile ? 4 : 8));
      await moment();
      if (dead) return;
      const world = keep(makeWorld(gl, tex, { high, lean: !high, mode, still }));
      await moment();
      if (dead) return;
      const people = keep(makePeople(world, tex, o));
      const mons = keep(makeMons(world, tex, o));
      await moment();
      if (dead) return;
      const keone = keep(makeSitter(high ? "high" : "mid"));
      const mood = keep(makeMood(world, camera));
      world.root.add(keone.root);
      scene.add(world.root);
      const glider = new Glider(camera, { w: now.current.size.width, h: now.current.size.height, ...now.current.cover });
      world.start(camera.position);
      people.start(camera.position);
      keone.update(0.016, camera.position);
      tex.want.founders();
      await warmUp(gl, scene, camera, high, () => dead);
      if (dead) return;
      live.current = { tex, world, people, mons, keone, mood, glider };
      if (process.env.NODE_ENV !== "production") Object.assign(window, { __home: { gl, scene, camera, ...live.current } });
      now.current.onMade();
    };
    build().catch((e: unknown) => {
      // the page goes back to its own scene
      console.warn("[home] the 3D rooms did not come up", e);
      if (!dead) now.current.onLost();
    });
    const lost = () => now.current.onLost();
    gl.domElement.addEventListener("webglcontextlost", lost);
    return () => {
      dead = true;
      unwatch();
      gl.domElement.removeEventListener("webglcontextlost", lost);
      const root = live.current?.world.root;
      live.current = null;
      if (root) scene.remove(root);
      else scene.clear();
      for (const m of made.reverse()) m.dispose();
    };
  }, [gl, scene, camera, high, mobile, still, mode]);

  const { left, right, top, bottom } = cover;
  useEffect(() => {
    live.current?.glider.size({ w: size.width, h: size.height, left, right, top, bottom });
  }, [size, left, right, top, bottom]);

  const reel = useRef(newReel());
  const pace = useRef(newPace());
  const run = useRef({ frames: 0, at: 0, t: 0, more: false });
  useFrame((_, dt) => {
    const l = live.current;
    if (!l) return;
    const d = Math.min(dt, 0.05);
    const n = now.current;
    const r = run.current;
    r.t += d;
    // two frames really drawn: now the picture over them may go
    if (++r.frames === 3) n.onReady();
    const g = l.glider;
    n.drive(g, d);
    if (g.at !== r.at) {
      r.at = g.at;
      if (r.at === 0) l.keone.glance();
    }
    // the pictures on the far walls, once the first look is over
    if (!r.more && (r.t > 2.5 || r.at !== 0)) {
      r.more = true;
      l.tex.want.gallery();
      l.tex.want.cards();
      l.tex.want.board();
    }
    l.mood.update(d, g.out, still);
    if (!still) l.tex.tick(d);
    l.world.update(d, camera);
    l.people.update(d, camera.position, g.goal, l.world.rooms.office.visible);
    l.mons.update(d, camera.position);
    l.keone.update(d, camera.position);
    turnReel(reel.current, l.tex, n.slides, camera.position.x, d);
    if (tooSlow(pace.current, dt)) n.slower();
  });
  return null;
}
