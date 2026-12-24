"use client";
/**
 * The room and the table: felt, padded rail, brass trim, lacquered apron,
 * chip tray, shoe and discard holder, the pool lamp, the velvet wall and the
 * "21" neon. Static: everything here is built once from the kit.
 */
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { CHIP, DISCARD_POS, FELT, RAIL, SHOE_POS, SHOE_YAW, TRAY } from "./layout";
import { DENOMS, type Kit } from "./kit";

export const LAMP_Y = 1.32;
/** the "21" sign's x: off to the dealer's right, beside the discard holder (Rig frames its top) */
export const SIGN_X = -0.66;

/** a tired tube: every nine seconds or so it dips for a few frames */
function flicker(state: { t: number; base: THREE.Color }, m: THREE.MeshBasicMaterial, dt: number) {
  state.t += dt;
  const k = state.t % 9 > 8.82 && state.t % 9 < 8.9 ? 0.5 : 1;
  m.color.copy(state.base).multiplyScalar(k);
}

function showLamp(g: THREE.Group, on: boolean) {
  g.visible = on;
}

export function Table({ kit, shadows, idleFlicker }: { kit: Kit; shadows: boolean; idleFlicker: boolean }) {
  const { mat, geo } = kit;
  const portrait = useThree((s) => s.size.width < s.size.height);
  const railEnds = useMemo(() => {
    const t0 = -0.035;
    const t1 = Math.PI + 0.035;
    return [t0, t1].map((t) => [RAIL.a * Math.cos(t), RAIL.y, FELT.z0 + RAIL.b * Math.sin(t)] as const);
  }, []);

  // chip rolls standing in the tray (a column of chips on edge, drawn as one textured cylinder each)
  const rolls = useMemo(() => {
    const order: (typeof DENOMS)[number][] = [10, 10, 50, 50, 100, 100, 500, 1000];
    const gap = TRAY.w / order.length;
    return order.map((d, i) => ({ d, x: TRAY.x - TRAY.w / 2 + gap * (i + 0.5) }));
  }, []);
  const shoeCards = useMemo(() => kit.cardFront(), [kit]);
  const rollGeo = useMemo(() => {
    const g = new THREE.CylinderGeometry(CHIP.r, CHIP.r, TRAY.d * 0.86, 32, 1, true);
    g.rotateX(Math.PI / 2);
    return g;
  }, []);

  const neon = useRef({ t: 0, base: mat.neon.color.clone() });
  const lamp = useRef<THREE.Group>(null);
  useFrame(({ camera }, dt) => {
    if (lamp.current) showLamp(lamp.current, camera.position.y < LAMP_Y - 0.08);
    if (!idleFlicker) return;
    flicker(neon.current, mat.neon, dt);
  });

  return (
    <group>
      {/* the room: carpet far below, the velvet wall beyond the dealer */}
      <mesh position={[0, -0.78, 0]} rotation-x={-Math.PI / 2} material={mat.floor} receiveShadow={shadows}>
        <planeGeometry args={[12, 12]} />
      </mesh>
      <mesh position={[0, 1.15, -2.7]} material={mat.curtain}>
        <planeGeometry args={[9, 4.4]} />
      </mesh>
      {/* felt, rail, trim */}
      <mesh geometry={geo.felt} material={mat.felt} receiveShadow={shadows} />
      <mesh geometry={geo.rail} material={mat.leather} castShadow={shadows} receiveShadow={shadows} />
      {railEnds.map((p, i) => (
        <mesh key={i} geometry={geo.railCap} material={mat.leather} position={p} />
      ))}
      <mesh geometry={geo.trim} material={mat.brass} />
      {/* the dealer's straight edge: a brass bar on a wooden ledge */}
      <mesh position={[0, 0.012, FELT.z0 - 0.03]} material={mat.wood} receiveShadow={shadows}>
        <boxGeometry args={[2.02, 0.03, 0.06]} />
      </mesh>
      <mesh position={[0, 0.01, FELT.z0 - 0.002]} rotation-z={Math.PI / 2} material={mat.brass}>
        <cylinderGeometry args={[0.007, 0.007, 1.9, 12]} />
      </mesh>
      {/* lacquered apron under the rail */}
      <mesh geometry={geo.apron} material={mat.wood} position={[0, -0.135, 0]} />
      <mesh position={[0, -0.45, -0.05]} material={mat.dark}>
        <cylinderGeometry args={[0.18, 0.28, 0.6, 24]} />
      </mesh>

      {/* chip tray: a wooden well with a brass rim, rolls of chips standing in it */}
      <group position={[TRAY.x, 0, TRAY.z]}>
        <mesh position={[0, 0.008, 0]} material={mat.wood} receiveShadow={shadows}>
          <boxGeometry args={[TRAY.w + 0.03, 0.016, TRAY.d + 0.02]} />
        </mesh>
        <mesh position={[0, 0.0175, TRAY.d / 2 + 0.01]} material={mat.brass}>
          <boxGeometry args={[TRAY.w + 0.034, 0.006, 0.006]} />
        </mesh>
        {rolls.map((r, i) => (
          <mesh key={i} geometry={rollGeo} material={mat.roll[r.d]} position={[r.x - TRAY.x, 0.016 + CHIP.r * 0.92, 0]} castShadow={shadows} />
        ))}
      </group>

      {/* the shoe: lacquered wedge, brass face plate; the back of the next card shows in its mouth */}
      <group position={SHOE_POS} rotation-y={SHOE_YAW}>
        <mesh geometry={geo.shoe} material={mat.lacquer} castShadow={shadows} />
        {/* the cards waiting under the shoe's glass top, and its brass face plate at the mouth */}
        <mesh geometry={shoeCards} material={mat.card} position={[0, 0.0755, -0.012]} rotation-x={-Math.PI / 2 - 0.33} scale={0.7} />
        <mesh position={[0, 0.018, -0.1135]} material={mat.brassSoft}>
          <boxGeometry args={[0.12, 0.034, 0.004]} />
        </mesh>
      </group>
      {/* discard holder: a lacquered box with a brass rim, the spent cards face down on top */}
      <group position={DISCARD_POS} rotation-y={-0.5}>
        <mesh position={[0, 0.03, 0]} material={mat.lacquer} castShadow={shadows}>
          <boxGeometry args={[0.12, 0.06, 0.15]} />
        </mesh>
        <mesh position={[0, 0.058, 0.076]} material={mat.brass}>
          <boxGeometry args={[0.124, 0.006, 0.004]} />
        </mesh>
        <mesh geometry={shoeCards} material={mat.card} position={[0, 0.0605, 0]} rotation-x={-Math.PI / 2} scale={0.7} />
      </group>

      {/* the dealer's sign: a "21" neon tube in a lacquered box on a brass foot, at the back left
          corner (v0.6: the dealer stands where it was, behind the tray), turned to the room. Not
          in portrait: the page's own name plate and the radio button fill those corners */}
      <group visible={!portrait} position={[SIGN_X, 0, FELT.z0 - 0.1]} rotation={[-0.12, 0.32, 0, "YXZ"]}>
        <mesh position={[0, 0.135, -0.012]} material={mat.lacquer}>
          <boxGeometry args={[0.36, 0.23, 0.02]} />
        </mesh>
        <mesh position={[0, 0.135, -0.0005]} material={mat.dark}>
          <planeGeometry args={[0.33, 0.2]} />
        </mesh>
        <mesh position={[0, 0.136, 0.001]} material={mat.neon}>
          <planeGeometry args={[0.31, 0.2325]} />
        </mesh>
        <mesh position={[0, 0.253, -0.012]} material={mat.brass}>
          <boxGeometry args={[0.364, 0.006, 0.024]} />
        </mesh>
        <mesh position={[0, 0.014, -0.012]} material={mat.brass}>
          <boxGeometry args={[0.2, 0.028, 0.05]} />
        </mesh>
      </group>

      {/* the pool lamp: lacquered shade, brass rim, the lit diffuser under it (hidden when the camera rises above it) */}
      <group ref={lamp} position={[0, LAMP_Y, 0.02]}>
        <mesh geometry={geo.lamp} material={mat.lacquer} />
        <mesh geometry={geo.lampInner} material={mat.bulb} position={[0, 0.02, 0]} />
        <mesh rotation-x={Math.PI / 2} material={mat.brass}>
          <torusGeometry args={[0.455, 0.008, 8, 64]} />
        </mesh>
        <mesh position={[0, 0.9, 0]} material={mat.dark}>
          <cylinderGeometry args={[0.004, 0.004, 1.1, 6]} />
        </mesh>
      </group>
    </group>
  );
}
