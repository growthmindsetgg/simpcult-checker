"use client";
/**
 * /lab/croupier: both croupiers behind a bare table, under the casino's kind of light.
 * Query: ?quality=high|mid|low, ?only=roulette|blackjack, ?view=front|three|close|back.
 * The test loop moves their hands over the felt (a reach, a sweep, a flick) so the IK, the lean
 * and the ponytail can be checked by eye. `window.__croupierLab` holds the controllers and lets
 * the screenshot scripts pin a pose: __croupierLab.pose("reachL" | "reachR" | "rest" | "loop").
 */
import { Environment, Lightformer, OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { useCallback, useEffect, useRef, useState } from "react";
import { Vector3 } from "three";
import { BLACKJACK_LOOK, ROULETTE_LOOK, type CroupierLook } from "@/casino/character/croupier/build";
import type { CroupierController } from "@/casino/character/croupier/controller";
import { Croupier } from "@/casino/character/croupier/Croupier";
import type { Quality } from "@/casino/contract";

const FLOOR = -0.72;
type Pose = "loop" | "rest" | "reachL" | "reachR" | "glance";
const lab = { pose: "loop" as Pose, t0: performance.now() };

function makeDrive(x: number) {
  const tmp = new Vector3();
  return (ctl: CroupierController) => {
    ctl.rest.l.set(x + 0.13, 0.012, -0.36);
    ctl.rest.r.set(x - 0.13, 0.012, -0.36);
    const g = ctl.goal;
    const t = (performance.now() - lab.t0) / 1000;
    g.look.set(x, 0, 0.1);
    g.lookW = 0.8;
    g.glance = lab.pose === "glance" ? 1 : 0;
    g.hands.l.w = 0;
    g.hands.r.w = 0;
    g.mouth = "smile";
    if (lab.pose === "reachL") {
      g.hands.l.pos.set(x + 0.28, 0.03, -0.05);
      g.hands.l.w = 1;
    } else if (lab.pose === "reachR") {
      g.hands.r.pos.set(x - 0.2, 0.03, 0.05);
      g.hands.r.w = 1;
      g.look.copy(g.hands.r.pos);
    } else if (lab.pose === "loop") {
      // a 6 s loop: right hand sweeps left to right across the felt, then the left hand flicks
      const c = t % 6;
      if (c < 3) {
        const u = c / 3;
        const w = Math.sin(Math.PI * Math.min(1, u * 1.2));
        tmp.set(x - 0.3 + 0.5 * u, 0.03 + 0.04 * Math.sin(Math.PI * u), -0.1 + 0.12 * Math.sin(Math.PI * u));
        g.hands.r.pos.copy(tmp);
        g.hands.r.w = w;
        g.hands.r.grip = u > 0.4 && u < 0.7 ? 1 : 0;
        g.look.copy(tmp);
      } else {
        const u = (c - 3) / 3;
        const w = Math.sin(Math.PI * u);
        tmp.set(x + 0.18 - 0.2 * u, 0.06, -0.12 + 0.1 * u);
        g.hands.l.pos.copy(tmp);
        g.hands.l.w = w;
        g.look.copy(tmp);
        g.mouth = u > 0.5 ? "grin" : "smile";
      }
    }
  };
}

function Table() {
  return (
    <>
      <mesh position={[0, -0.02, 0]} receiveShadow>
        <boxGeometry args={[3, 0.04, 0.7]} />
        <meshStandardMaterial color="#1f5a3e" roughness={0.95} />
      </mesh>
      <mesh position={[0, -0.01, -0.34]} rotation={[0, 0, Math.PI / 2]}>
        <capsuleGeometry args={[0.025, 2.9, 4, 12]} />
        <meshPhysicalMaterial color="#3a1a14" roughness={0.4} clearcoat={1} />
      </mesh>
      <mesh position={[0, FLOOR, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[20, 20]} />
        <meshStandardMaterial color="#160a1c" roughness={0.6} />
      </mesh>
    </>
  );
}

function One({ look, x, quality }: { look: CroupierLook; x: number; quality: Quality }) {
  const [drive] = useState(() => makeDrive(x));
  const onController = useCallback(
    (c: CroupierController | null) => {
      const w = window as unknown as { __croupierLab?: { ctl: Record<string, CroupierController | null> } };
      (w.__croupierLab ??= { ctl: {} } as never).ctl[look.id] = c;
    },
    [look.id],
  );
  return (
    <group position={[x, FLOOR, -0.55]}>
      <Croupier quality={quality} look={look} drive={drive} onController={onController} castShadow={quality === "high"} />
    </group>
  );
}

const VIEWS = {
  front: { pos: [0, 0.75, 1.6], target: [0, 0.35, -0.5] },
  three: { pos: [1.1, 0.95, 1.2], target: [0, 0.35, -0.5] },
  close: { pos: [0, 0.62, 0.35], target: [0, 0.52, -0.55] },
  back: { pos: [0.6, 0.9, -2.1], target: [0, 0.35, -0.5] },
} as const;

export default function CroupierLabScene() {
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const quality = ((params.get("quality") as Quality) || "high") as Quality;
  const only = params.get("only");
  const view = VIEWS[(params.get("view") as keyof typeof VIEWS) || "front"] ?? VIEWS.front;
  const looks = only === "roulette" ? [ROULETTE_LOOK] : only === "blackjack" ? [BLACKJACK_LOOK] : [ROULETTE_LOOK, BLACKJACK_LOOK];
  const xs = looks.length === 1 ? [0] : [-0.42, 0.42];
  const ready = useRef(false);
  useEffect(() => {
    if (ready.current) return;
    ready.current = true;
    const w = window as unknown as { __croupierLab?: Record<string, unknown> };
    w.__croupierLab ??= { ctl: {} };
    w.__croupierLab.pose = (p: Pose) => {
      lab.pose = p;
      lab.t0 = performance.now();
    };
    w.__croupierLab.at = (sec: number) => {
      lab.t0 = performance.now() - sec * 1000;
    };
  }, []);
  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <Canvas shadows={quality === "high"} dpr={[1, 2]} camera={{ position: view.pos as never, fov: 34, near: 0.05, far: 60 }} gl={{ antialias: true }}>
        <color attach="background" args={["#1a0b2a"]} />
        <ambientLight intensity={0.15} color="#6e54ff" />
        <spotLight position={[0.4, 2.6, 1.2]} angle={0.7} penumbra={0.7} intensity={38} color="#ffe0c4" castShadow={quality === "high"} shadow-mapSize={[1024, 1024]} shadow-bias={-0.0004} />
        <spotLight position={[-1.6, 1.0, -1.7]} intensity={9} angle={0.7} penumbra={1} color="#6e54ff" />
        <hemisphereLight args={["#5a3f9e", "#3a1f2a", 0.32]} />
        <Environment resolution={256} frames={1}>
          <Lightformer form="rect" intensity={2.2} color="#ffe6ee" position={[0, 4, 2]} scale={[4, 2, 1]} rotation-x={Math.PI / 2} />
          <Lightformer form="rect" intensity={0.8} color="#ff3fae" position={[4, 1, 1]} scale={[1, 3, 1]} rotation-y={-Math.PI / 2} />
          <Lightformer form="rect" intensity={0.6} color="#6e54ff" position={[-4, 1.5, -1]} scale={[2, 3, 1]} rotation-y={Math.PI / 2} />
          <Lightformer form="rect" intensity={1.2} color="#fff1e0" position={[0, 1.5, 5]} scale={[3, 2, 1]} />
        </Environment>
        <Table />
        {looks.map((l, i) => (
          <One key={l.id} look={l} x={xs[i]} quality={quality} />
        ))}
        <OrbitControls makeDefault target={view.target as never} />
      </Canvas>
    </div>
  );
}
