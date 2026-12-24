/**
 * Keone at his machine: the same figure the slot page has, sitting on one of the stools in the row,
 * in the clothes the visitor picked (casino/character/look.ts). Plain three.js, one update() a frame.
 */
import { Group, type Vector3 } from "three";
import { buildKeone } from "@/casino/character/build";
import { KeoneController } from "@/casino/character/controller";
import { DEFAULT_LOOK, keoneLook } from "@/casino/character/look";
import { buildOutfit } from "@/casino/character/outfit";
import { SEAT } from "../opening";
import { AT } from "../plan";
import { SEAT_X } from "../stands";

export function makeSitter(quality: "high" | "mid") {
  const rig = buildKeone(quality);
  const outfit = buildOutfit(rig, quality);
  for (const m of rig.shadowCasters) m.castShadow = false;
  const ctl = new KeoneController();
  ctl.attach(rig);
  ctl.snap("seated");
  outfit.apply(keoneLook.get());
  const off = keoneLook.subscribe(() => {
    outfit.apply(keoneLook.get());
    if (ctl.state === "seated") ctl.glance(1.4);
  });
  const root = new Group();
  root.position.set(SEAT_X, -SEAT.lower, AT.slots.z - SEAT.nearer);
  root.add(rig.root);
  return {
    root,
    glance: () => ctl.glance(1.6),
    update(dt: number, viewer: Vector3) {
      ctl.camPos.copy(viewer).sub(root.position);
      ctl.update(dt);
    },
    dispose() {
      off();
      // the tee's materials are shared with the slot page: leave them plain
      outfit.apply(DEFAULT_LOOK);
      ctl.attach(null);
      ctl.dispose();
    },
  };
}
export type Sitter = ReturnType<typeof makeSitter>;
