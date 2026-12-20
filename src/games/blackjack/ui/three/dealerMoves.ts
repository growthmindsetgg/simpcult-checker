/**
 * The blackjack dealer's choreography: a pure function of the timed table scene (scene.ts) and the
 * clock, exactly like the cards and chips in Play.tsx. She never times anything: every beat is read
 * off the timestamps the game hook already put on the scene, so her hands line up with the cards
 * by construction, she can join mid-hand like the table does, and nothing waits for her.
 *
 *   a card leaves the shoe at card.at   her LEFT hand (the shoe is on her left) is at the shoe's
 *                                       mouth DEAL.lead ms before, draws the card out and pitches
 *                                       it along its flight for DEAL.pitch ms, then goes back to
 *                                       the shoe if another card follows, or to the felt.
 *   the hole card turns at flipAt       her RIGHT hand is on the card FLIP.lead ms before and
 *                                       turns it over with the flip (T.flip ms).
 *   last hand to the discard at .at     her right hand gathers at the dealer's cards and sweeps
 *                                       with them to the discard holder (T.sweep ms).
 *   chips paid at st.at / taken at      her right hand works the tray: out to the player for a
 *   st.leaveAt                          payout, a pull back in for a collection.
 *   results (outcomeAt)                 a glance to the player; a grin when they won, a soft
 *                                       sympathetic look when they lost.
 * Reduced motion ("quick"): cards appear at once, so her moves shrink to short, small reaches.
 *
 * Three-free (plain numbers) so it can be tested with node --test.
 */
import { T, type TableScene } from "../scene";
import { DISCARD_POS, SHOE_MOUTH, TRAY, slotFor, stackSpot } from "./layout";

export type V3 = { x: number; y: number; z: number };
export type HandOut = V3 & { w: number; grip: number; palm: number };
export type DealerOut = {
  l: HandOut;
  r: HandOut;
  look: V3;
  lookW: number;
  glance: number;
  lean: number;
  mouth: "smile" | "o" | "grin";
  happy: number;
  browUp: number;
};

/** where she stands: behind the dealer's straight edge, facing you (+Z) */
export const DEALER = {
  x: 0,
  z: -0.68,
  /** her floor: the felt meets her at the waist (the room's carpet is at −0.78, out of sight) */
  floorY: -0.66,
  scale: 0.92,
} as const;

/** ms: how early her hand is at the shoe before a card leaves it, and how long she pitches it */
export const DEAL = { lead: 200, pitch: 150, settle: 260 } as const;
export const FLIP = { lead: 170, after: 220 } as const;
export const SWEEP = { lead: 180, after: 200 } as const;
export const TRAY_MOVE = { lead: 160, reach: 260, after: 220 } as const;

export function makeDealerOut(): DealerOut {
  const h = (): HandOut => ({ x: 0, y: 0, z: 0, w: 0, grip: 0, palm: 1 });
  return { l: h(), r: h(), look: { x: 0, y: 0, z: 0 }, lookW: 0, glance: 0, lean: 0, mouth: "smile", happy: 0, browUp: 0 };
}

const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const smooth = (t: number) => {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
};
/** 0 → 1 over [a, b], held, 1 → 0 over [c, d] */
const envelope = (t: number, a: number, b: number, c: number, d: number) => smooth((t - a) / (b - a)) * (1 - smooth((t - c) / (d - c)));

/** the shoe's mouth, just above where the card's flight starts (where her fingers draw it) */
export const MOUTH: V3 = { x: SHOE_MOUTH[0], y: SHOE_MOUTH[1] + 0.03, z: SHOE_MOUTH[2] };
export const DISCARD: V3 = { x: DISCARD_POS[0], y: 0.1, z: DISCARD_POS[2] };

type Beat = { hand: "l" | "r"; w: number; x: number; y: number; z: number; grip: number; palm: number; look: V3 | null; lookW: number };
const beat: Beat = { hand: "l", w: 0, x: 0, y: 0, z: 0, grip: 0, palm: 1, look: null, lookW: 0 };
const _look: V3 = { x: 0, y: 0, z: 0 };

function put(out: DealerOut, b: Beat) {
  const h = out[b.hand];
  if (b.w <= h.w) return;
  h.x = b.x;
  h.y = b.y;
  h.z = b.z;
  h.w = b.w;
  h.grip = b.grip;
  h.palm = b.palm;
  if (b.look && b.lookW >= out.lookW) {
    out.look.x = b.look.x;
    out.look.y = b.look.y;
    out.look.z = b.look.z;
    out.lookW = b.lookW;
  }
}

/**
 * Her goal at `now` (performance.now() ms) for `scene`. Pure: the same scene and time always give
 * the same pose.
 */
export function dealerAt(scene: TableScene, now: number, quick: boolean, out: DealerOut): DealerOut {
  out.l.w = 0;
  out.r.w = 0;
  out.l.grip = 0;
  out.r.grip = 0;
  out.glance = 0;
  out.lean = 0;
  out.mouth = "smile";
  out.happy = 0;
  out.browUp = 0;
  // the default look: across the felt to you, drifting a little (none with reduced motion); her face
  // stays toward the camera instead of down at the cloth
  const drift = quick ? 0 : Math.sin(now * 0.00031) * 0.18;
  out.look.x = drift;
  out.look.y = 0.3;
  out.look.z = 0.8;
  out.lookW = 0.7;
  const k = quick ? 0.35 : 1; // reduced motion: small moves

  // ── dealing: left hand at the shoe, a pitch along each card's flight ──
  for (const c of scene.cards) {
    const dt = now - c.at;
    if (dt < -DEAL.lead - 120 || dt > DEAL.pitch + DEAL.settle) continue;
    const slot = slotFor(c.owner, c.index, scene.hands, c.sideways);
    // reach in to the mouth, hold, then pitch: the hand follows the card a short way out
    const pu = smooth(dt / DEAL.pitch) * (quick ? 0.25 : 1);
    const f = 0.22 * k * pu;
    beat.hand = "l";
    beat.x = MOUTH.x + (slot.x - MOUTH.x) * f;
    beat.z = MOUTH.z + (slot.z - MOUTH.z) * f;
    beat.y = MOUTH.y + 0.03 * Math.sin(Math.PI * pu) * k;
    beat.w = envelope(dt, -DEAL.lead - 120, -DEAL.lead + 40, DEAL.pitch, DEAL.pitch + DEAL.settle);
    beat.grip = dt < 0 ? 0.9 : 1 - pu;
    beat.palm = 0.9;
    _look.x = dt < 0 ? MOUTH.x : slot.x;
    _look.y = 0;
    _look.z = dt < 0 ? MOUTH.z : slot.z;
    beat.look = _look;
    beat.lookW = 0.95;
    put(out, beat);
  }

  // ── the hole card turns: right hand on it, a lift and a turn with the flip ──
  for (const c of scene.cards) {
    if (c.flipAt === null) continue;
    const dt = now - c.flipAt;
    if (dt < -FLIP.lead - 140 || dt > T.flip + FLIP.after + 200) continue;
    const slot = slotFor(c.owner, c.index, scene.hands, c.sideways);
    const fu = clamp01(dt / T.flip);
    beat.hand = "r";
    beat.x = slot.x + 0.02;
    beat.z = slot.z - 0.03;
    beat.y = 0.03 + 0.05 * Math.sin(Math.PI * fu) * k;
    beat.w = envelope(dt, -FLIP.lead - 140, -FLIP.lead + 20, T.flip, T.flip + FLIP.after + 200);
    beat.grip = dt > 0 && dt < T.flip ? 1 : 0.4;
    // the wrist turns with the card: palm down → thumb up → over
    beat.palm = 1 - 0.8 * Math.sin(Math.PI * fu);
    beat.look = slot;
    beat.lookW = 1;
    put(out, beat);
  }

  // ── last hand's cards to the discard: gather at the dealer's cards, sweep to the holder ──
  if (scene.discard) {
    const dt = now - scene.discard.at;
    if (dt > -SWEEP.lead - 140 && dt < T.sweep + SWEEP.after + 220) {
      const su = smooth(dt / T.sweep);
      const fromX = 0.0;
      const fromZ = -0.2;
      beat.hand = "r";
      beat.x = fromX + (DISCARD.x - fromX) * su;
      beat.z = fromZ + (DISCARD.z - fromZ) * su;
      beat.y = 0.035 + 0.05 * Math.sin(Math.PI * su) * k;
      beat.w = envelope(dt, -SWEEP.lead - 140, -SWEEP.lead + 40, T.sweep, T.sweep + SWEEP.after + 220);
      beat.grip = dt > 0 && dt < T.sweep ? 0.8 : 0.3;
      beat.palm = 1;
      _look.x = beat.x;
      _look.y = 0;
      _look.z = beat.z;
      beat.look = _look;
      beat.lookW = 0.9;
      put(out, beat);
    }
  }

  // ── chips: a payout leaves the tray; a collection comes back to it ──
  for (const st of scene.stacks) {
    const [sx, sz] = stackSpot(st.hand, scene.hands, st.kind);
    if (st.kind === "pay") {
      const dt = now - st.at;
      if (dt > -TRAY_MOVE.lead - 140 && dt < TRAY_MOVE.reach + TRAY_MOVE.after + 200) {
        const u = smooth(dt / TRAY_MOVE.reach) * k;
        beat.hand = "r";
        beat.x = TRAY.x + 0.06 + (sx - TRAY.x) * 0.25 * u;
        beat.z = TRAY.z + 0.02 + (sz - TRAY.z) * 0.18 * u;
        beat.y = 0.045 + 0.02 * Math.sin(Math.PI * u);
        beat.w = envelope(dt, -TRAY_MOVE.lead - 140, -TRAY_MOVE.lead + 30, TRAY_MOVE.reach, TRAY_MOVE.reach + TRAY_MOVE.after + 200);
        beat.grip = dt < TRAY_MOVE.reach * 0.6 ? 0.7 : 0;
        beat.palm = 1;
        _look.x = sx;
        _look.y = 0;
        _look.z = sz;
        beat.look = _look;
        beat.lookW = 0.85;
        put(out, beat);
      }
    }
    if (st.leaveAt !== null && st.leaveTo === "dealer") {
      const dt = now - st.leaveAt;
      if (dt > -TRAY_MOVE.lead - 140 && dt < T.sweep + TRAY_MOVE.after + 200) {
        const u = smooth(dt / T.sweep);
        // out toward the stack, then the pull home to the tray
        const reach = (1 - u) * 0.2 * k;
        beat.hand = "r";
        beat.x = TRAY.x + 0.04 + (sx - TRAY.x) * reach;
        beat.z = TRAY.z + 0.05 + (sz - TRAY.z) * reach;
        beat.y = 0.03;
        beat.w = envelope(dt, -TRAY_MOVE.lead - 140, -TRAY_MOVE.lead + 30, T.sweep, T.sweep + TRAY_MOVE.after + 200);
        beat.grip = 0.2;
        beat.palm = 1;
        _look.x = sx;
        _look.y = 0;
        _look.z = sz;
        beat.look = _look;
        beat.lookW = 0.85;
        put(out, beat);
      }
    }
  }

  // ── the result: a look up at the player ──
  if (scene.outcomeAt !== null) {
    const dt = now - scene.outcomeAt;
    if (dt > 0 && dt < 3200) {
      const g = envelope(dt, 250, 650, 2300, 3200);
      const kinds = scene.outcomes.filter((o): o is NonNullable<typeof o> => o !== null);
      const won = kinds.some((o) => o === "win" || o === "blackjack");
      const lost = !won && kinds.some((o) => o === "lose");
      out.glance = quick ? 0 : Math.max(out.glance, g * (out.l.w > 0.5 || out.r.w > 0.5 ? 0.4 : 1));
      if (won) {
        out.mouth = dt > 250 && dt < 2700 ? "grin" : "smile";
        out.happy = g;
        out.browUp = 0.3 * g;
      } else if (lost) {
        out.browUp = 0.6 * g;
        out.mouth = dt > 300 && dt < 1500 ? "o" : "smile";
      }
    }
  }

  // ── idle: an occasional look up at you between hands ──
  if (!quick && out.l.w < 0.01 && out.r.w < 0.01 && out.glance < 0.01) {
    const cyc = (now / 1000 + 3) % 11;
    if (cyc < 1.7) out.glance = envelope(cyc, 0, 0.45, 1.2, 1.7) * 0.85;
  }
  return out;
}
