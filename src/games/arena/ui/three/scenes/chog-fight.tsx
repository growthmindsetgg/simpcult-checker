"use client";
/** placeholder scene: replaced by the real one */
import type { SceneProps } from "./types";

export default function Scene(props: SceneProps) {
  void props;
  return (
    <>
      <ambientLight intensity={0.6} />
      <mesh position={[0, 0.8, 0]}>
        <sphereGeometry args={[0.8, 48, 48]} />
        <meshPhysicalMaterial color="#7c3aed" roughness={0.25} clearcoat={1} />
      </mesh>
    </>
  );
}
