"use client";
/**
 * A canvas that has stopped drawing still shows its last picture over the flat table, so the game
 * looks frozen while it plays on underneath. This notices (the page is painting, the canvas isn't)
 * and says so, once. Mount inside a Canvas, only while its frame loop should be running.
 */
import { useEffect } from "react";
import { addAfterEffect } from "@react-three/fiber";

/** this much time of the page painting with no frame finished (a long task counts as 100 ms) */
const STALL_MS = 6000;

export function DrawWatch({ onStall }: { onStall(): void }) {
  useEffect(() => {
    let raf = 0;
    // counts loops that got to their end: one that throws part way (a frame callback, the render) doesn't
    let drawn = 0;
    const off = addAfterEffect(() => void drawn++);
    let seen = drawn;
    let still = 0;
    let last = performance.now();
    const look = (now: number) => {
      still = drawn === seen ? still + Math.min(100, now - last) : 0;
      seen = drawn;
      last = now;
      if (still >= STALL_MS) return onStall();
      raf = requestAnimationFrame(look);
    };
    raf = requestAnimationFrame(look);
    return () => {
      cancelAnimationFrame(raf);
      off();
    };
  }, [onStall]);
  return null;
}
