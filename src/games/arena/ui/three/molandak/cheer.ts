/**
 * What the Derby's fans do beyond the room's mood, worked out once a frame from the show (never
 * from anything that isn't on screen yet):
 *   the wave    runs round the course with the front of the pack, higher every lap
 *   the lead    changes hands: the new leader's backers leap up, and keep simmering while it leads
 *   the result  once it is OUT (a photo finish: the judge's call, never the line): the winner's
 *               backers go wild, many of the others slump
 *   your pick   this viewer's only: its backers stir as you pick it, and more while it leads
 * Reduced motion: no wave, and no jumping (crowd.ts holds everything still); the same people still
 * stand for the straight, the leader and the winner.
 */
import type { FanCheer } from "../crowd/crowd";
import { SHOW_BURSTS } from "../crowd/puff";
import type { ShowFrame } from "./frame";
import { LAP, STRAIGHT, clamp01, lapOf, smooth } from "./layout";
import { ENCLOSURE, INNER, STAND } from "./stands";

export const newCheer = (): FanCheer & { picked: number; pickedAt: number } => ({ field: 6, pack: 0, wave: 0, lead: -1, lift: 0, winner: -1, result: 0, pick: -1, stir: 0, picked: -2, pickedAt: -Infinity });

const HALF = STRAIGHT / 2;
/** how long your runner's backers answer your pick (s) */
const PICK_S = 1.8;

/** how far a lead change's cheer has got, `ms` after it: up in a fifth of a second, gone in about three */
export const leadCheer = (ms: number) => (ms < 0 ? 0 : clamp01(ms / 200) * Math.exp(-Math.max(0, ms - 500) / 1100));

export function updateCheer(o: ReturnType<typeof newCheer>, f: ShowFrame, reduced: boolean) {
  o.field = f.n;
  const running = f.round && f.started;
  const lead = f.order[0] ?? 0;
  const s = f.s[lead] ?? 0;
  // the wave: from the off, a little higher each lap; on the line it stays with whoever is there
  const u = s / LAP;
  o.pack = u - Math.floor(u);
  o.wave = running && !reduced ? smooth(0, 1500, f.vms - f.runStart) * (0.66 + 0.12 * (lapOf(s) - 1)) : 0;
  // through a photo the wave holds at the post, so it can't lean toward either of them
  const undecided = !!f.photo && !f.called && f.celebrate >= 0;
  if (undecided) o.pack = 0;

  // the lead: the story's own lead changes (each held long enough to be called)
  o.lead = running && !undecided ? lead : -1;
  let lift = 0;
  if (running && f.story && f.celebrate < 0) {
    for (const e of f.story.events) {
      if (e.ms > f.vms) break;
      if (e.kind === "lead" || e.kind === "off") lift = leadCheer(f.vms - e.ms);
      else if (e.kind === "surge" && e.lane === lead) lift = Math.max(lift, 0.5 * leadCheer(f.vms - e.ms));
    }
    lift = Math.max(lift, 0.22);
  }
  o.lift = lift;

  // the result, once it's out: the winner's backers go wild for as long as the show has left
  o.winner = f.called ? f.winner : -1;
  o.result = f.called && f.fete >= 0 ? smooth(0, 0.5, f.fete) * (1 - 0.25 * smooth(7, 10, f.fete)) : 0;

  // your runner: its backers answer the pick, and again whenever it leads
  if (f.pick !== o.picked) {
    // (not for the pick the page opens on)
    if (o.picked !== -2) o.pickedAt = f.t;
    o.picked = f.pick;
  }
  const mine = f.picks.length ? f.picks : [];
  const ahead = running && !undecided && f.celebrate < 0 && mine.includes(lead);
  o.pick = ahead ? lead : f.pick;
  const since = f.t - o.pickedAt;
  const answer = !f.round && f.pick >= 0 && since < PICK_S ? smooth(0, 0.2, since) * (1 - smooth(PICK_S - 0.7, PICK_S, since)) : 0;
  o.stir = Math.max(answer, ahead ? 0.9 : 0);
}

const bursts = Array.from({ length: SHOW_BURSTS }, () => ({ x: 0, y: 0, z: 0, age: -1, key: -1 }));
/**
 * On the result: bursts over the crowd, two of them just behind the winner as it pulls up (on the
 * inside of the course there: the enclosure, or on round the bend) and one over its block of the
 * grandstand. Three times over, each from where the winner is as that burst goes off.
 */
export function showBursts(f: ShowFrame) {
  bursts.forEach((b, i) => {
    b.age = -1;
    const age = f.round && f.called && f.fete >= 0 && f.winner >= 0 ? f.fete - 0.3 - i * 0.7 : -1;
    const k = Math.floor(age / 2.1);
    if (age < 0 || k > 2) {
      b.key = -1;
      return;
    }
    b.age = age - k * 2.1;
    if (b.key === k) return;
    b.key = k;
    const j = ((k * 7 + i * 3) % 5) / 5 - 0.4;
    if (i < 2) {
      const x = f.px[f.winner] + (i ? 1.5 : -1.3) + j;
      const a = Math.atan2(x - HALF, Math.max(f.pz[f.winner], 0.1));
      b.x = x > HALF ? HALF + Math.sin(a) * (INNER.r0 + 0.3) : x;
      b.z = x > HALF ? Math.cos(a) * (INNER.r0 + 0.3) : ENCLOSURE.z0 + 0.3;
      b.y = 0.62;
    } else {
      b.x = -STAND.halfLen + ((f.winner + 0.5 + j * 0.7) / f.n) * 2 * STAND.halfLen;
      b.y = 3;
      b.z = STAND.z0 + 5;
    }
  });
  return bursts;
}
