"use client";
/**
 * The dealer: the shared croupier (src/casino/character/croupier) in the blackjack look (platinum
 * bob, the black Simp Cult tee with pink ringer trim, a tattoo on each forearm), behind the tray.
 * Her moves are dealerMoves.ts, a pure function of the table scene and the clock, read each frame
 * like Play.tsx reads the cards, so she can't fall out of step with them. While her hands are free
 * she also answers you: a tap on the table draws her eyes to it, then up to you with a grin.
 */
import { useCallback, useRef } from "react";
import { Croupier } from "@/casino/character/croupier/Croupier";
import { BLACKJACK_LOOK, croupierGeometry, croupierMaterials } from "@/casino/character/croupier/build";
import type { CroupierController } from "@/casino/character/croupier/controller";
import { getTouch } from "../preview";
import { getScene } from "../scene";
import { DEALER, dealerAt, makeDealerOut } from "./dealerMoves";
import type { Kit } from "./kit";

/** her geometry and painted textures ahead of the mount (one task, after the kit's env exists) */
export function prepareDealer(quality: "high" | "mid", kit: Kit) {
  croupierGeometry(quality);
  croupierMaterials(BLACKJACK_LOOK, kit.env);
}

/** a tap's answer (ms): eyes on the spot, then up to you, then back to the table */
const REACT = { look: 480, total: 1700 } as const;

export function Dealer({ kit, quality, shadows, reducedMotion }: { kit: Kit; quality: "high" | "mid"; shadows: boolean; reducedMotion: boolean }) {
  const out = useRef(makeDealerOut());
  const drive = useCallback(
    (ctl: CroupierController) => {
      const o = dealerAt(getScene(), performance.now(), reducedMotion, out.current);
      // at rest her hands lie on the wooden ledge behind the chip tray
      ctl.rest.l.set(0.14, 0.046, -0.525);
      ctl.rest.r.set(-0.14, 0.046, -0.525);
      const g = ctl.goal;
      for (const side of ["l", "r"] as const) {
        const h = o[side];
        g.hands[side].pos.set(h.x, h.y, h.z);
        g.hands[side].w = h.w;
        g.hands[side].grip = h.grip;
        g.hands[side].palm = h.palm;
      }
      g.look.set(o.look.x, o.look.y, o.look.z);
      g.lookW = o.lookW;
      g.glance = o.glance;
      g.lean = o.lean;
      g.mouth = o.mouth;
      g.happy = o.happy;
      g.browUp = o.browUp;
      const touch = getTouch();
      const since = performance.now() - touch.at;
      if (since < REACT.total && o.l.w < 0.05 && o.r.w < 0.05 && o.glance < 0.05) {
        g.lookW = 1;
        g.browUp = Math.max(o.browUp, 0.7);
        if (since < REACT.look || reducedMotion) g.look.set(touch.x, 0, touch.z);
        else {
          g.glance = 1;
          g.mouth = "grin";
          g.happy = Math.max(o.happy, 0.6);
        }
      }
    },
    [reducedMotion],
  );
  // dev: screenshot scripts and numeric checks read her controller
  const onController = useCallback((c: CroupierController | null) => {
    if (process.env.NODE_ENV === "production") return;
    (window as unknown as { __bjDealer?: CroupierController | null }).__bjDealer = c;
  }, []);
  return (
    <group position={[DEALER.x, DEALER.floorY, DEALER.z]} scale={DEALER.scale}>
      <Croupier quality={quality} look={BLACKJACK_LOOK} env={kit.env} reducedMotion={reducedMotion} castShadow={shadows} drive={drive} onController={onController} />
    </group>
  );
}
