/**
 * The Chog Fight world: builds the set, the two fighters and the effects as one plain three.js
 * graph, and advances everything from `arenaShow` once per frame. React only mounts it.
 *
 * During a round every pose, flash, shake and HP value is a pure function of the show clock
 * (`arenaShow.elapsed()`), so the 3D show ends exactly when the shell's timeline does. Between
 * rounds the fighters ease back to their idle from wherever the last show left them.
 *
 * Fight night (Chog only): in the last seconds of betting the ring walks are staged off the time
 * to the bell (`arenaShow` closesAt; chog/entrance.ts): lights down, the big screen, pyro, each
 * fighter down the aisle into its corner, the tale of the tape. The referee (chog/referee.ts) and
 * the corner teams (chog/corner.ts) work the whole show from chog/ringside.ts; the broadcast
 * graphics are chog/broadcast.ts over the shared overlay. No award is worn before the result: the
 * winner's medal is hung after the result card (ringside.ts awardAt).
 *
 * Chog Fight v3 (script v5, `plan.v3`): the poses come from chog/moves.ts (takedowns, ground-and-
 * pound, pins, dives, the pin and decision endings) with `place` putting the bodies where the moves
 * need them (one on top of the other, lifted, overlapping); the referee, the camera, the shake, the
 * medal and the ending's lights from chog/v3.ts. v2 fights take exactly the v2 path.
 */
import { Color, Group, MathUtils, Mesh, MeshStandardMaterial, PerspectiveCamera, Vector3, type ShaderMaterial, type Texture, type WebGLRenderer } from "three";
import type { Lineup } from "../../../engine";
import { arenaShow, type ShowState } from "../../showStore";
import { FIGHT, FIGHT_V3, damageOf, fightFrame, fightOf, fightPlan, type FightFrame, type FightPlan } from "../../timeline";
import { shotAt, traumaAt } from "../fight/director";
import { FightOverlay, screenBox, type ScreenBox } from "../fight/overlay";
import { Confetti, DizzyStars, Dust, FloorDisc, HpBar, ImpactStar, Spray } from "./fx";
import { ARENA_GAMES } from "../../../config";
import { lookFor, type ChogWalkout, type Quirk } from "../looks";
import { fightMood, newMood } from "../crowd/mood";
import { DEFAULT_COLORS, STANCE_X } from "./palette";
import { Pose, corner as cornerPose, powerOf, relax, showPoses, smooth, type ShowSample } from "./pose";
import { ChogFighter, ChogKit } from "./rig";
import { RingSet } from "./set";
import { cornerYaw, entranceMood, lerpAngle, preShowAt, type PreFrame, type Walker } from "./entrance";
import { awardAt, cornerAt, refereeAt, refereePre, type Body, type Corner } from "./ringside";
import { Referee } from "./referee";
import { CornerTeams } from "./corner";
import { Venue } from "./venue";
import { ChogBroadcast, type CardInfo } from "./broadcast";
import { EXPR, weaveNormals } from "./textures";
import { clothFinish } from "./materials";
import { kitDetail } from "./wardrobe";
import { outfitFor } from "./outfit";
import { billing } from "./billing";
import { showPosesV3, type Place, type ShowSampleV3 } from "./moves";
import { DEMOS } from "./demo";
import { ROPE, ropeY, vaultPose } from "./ropes";

/**
 * Off the ropes (world.offRopes): a torso stays this far inside the rope lines: the body's radius
 * (× the fighter's scale) and a gap; it eases in over the last `knee` (m). A body lifted off the
 * canvas (its hips `lifted` m up: up on the ropes for a dive) is left where its move puts it.
 */
export const OFF_ROPES = { body: 0.25, gap: 0.012, knee: 0.08, lifted: [0.12, 0.35], hipY: 0.3 } as const;

/**
 * v0.6 power boost (ui/three/boost/BoostFx, mounted by scenes/chog-fight.tsx): a chog's size for the
 * aura (m: the spikes' top, the shoulders' half-width) and where the crowd's phone flashes go (m
 * from the ring's centre: the second row of the stands, set.ts STANDS).
 */
export const BOOST_BODY = { height: 1.35, radius: 0.42, crowdRadius: 3.6 } as const;
import { DECISION, awardV3, groundPunches, hushMood, hushOf, lightsV3, refereeV3, shotV3, shown, traumaV3, type ShotV3, type ShowLights } from "./v3";

/** before a lineup arrives: the first two of the house roster (whose colours DEFAULT_COLORS are) */
const DEFAULT_IDS = ARENA_GAMES["chog-fight"].roster.slice(0, 2).map((c) => c.id);
const DEFAULT_NAMES = ARENA_GAMES["chog-fight"].roster.slice(0, 2).map((c) => c.name);
/**
 * The fighters are solid: centre to centre along the fight line, the heads (with their crowns of
 * spikes) and the bodies never come closer than this. Blows land with the gloves at full reach.
 */
const HEAD_GAP = 0.7;
const BODY_GAP = 0.6;

export type Tier = { quality: "high" | "mid"; constrained: boolean; reducedMotion: boolean };

const damp = (a: number, b: number, lambda: number, dt: number) => MathUtils.damp(a, b, lambda, dt);
const DEV = process.env.NODE_ENV !== "production" && typeof window !== "undefined";
const DEV_CAM = DEV ? new URLSearchParams(window.location.search).get("ccam") : null;
/** each fighter's facing in the ring (along the fight line) */
const YAW0 = [Math.PI / 2, -Math.PI / 2] as const;
/** the crowd's reaction lag in the pre-show (as in the fight: the slowest react this much later) */
const LAG_MS = 320;

export class ChogWorld {
  group = new Group();
  private kit: ChogKit;
  private weave: ReturnType<typeof weaveNormals> | null;
  private set: RingSet;
  private fighters: [ChogFighter, ChogFighter];
  private poses: [Pose, Pose] = [new Pose(), new Pose()];
  private idle: [Pose, Pose] = [new Pose(), new Pose()];
  private bars: [HpBar, HpBar] = [new HpBar(), new HpBar()];
  private discs: [FloorDisc, FloorDisc];
  private star = new ImpactStar();
  /** the glint on a glove loading up a power shot (the intent you can read before it lands) */
  private charge = new ImpactStar();
  private spray = new Spray(48);
  private canvasDust = new Spray(60);
  private stam: [HpBar, HpBar] = [new HpBar(), new HpBar()];
  private keyBase = 0;
  /** each fighter's actual stage x this frame (after the poses and the separation) */
  private at: [number, number] = [-STANCE_X, STANCE_X];
  private v3 = new Vector3();
  private v4 = new Vector3();
  private confetti: Confetti;
  private dizzy = new DizzyStars();
  private overlay = new FightOverlay();
  private dust: Dust | null = null;
  private lineup: Lineup | null | undefined = undefined;
  private colors = DEFAULT_COLORS.map((c) => ({ ...c }));
  /** each fighter's idle / guard quirk, from its look */
  private quirks: [Quirk, Quirk] = [lookFor(DEFAULT_IDS[0]).quirk, lookFor(DEFAULT_IDS[1]).quirk];
  // damped state (between rounds, and the camera's base)
  private pick = [0, 0];
  private barA = 0;
  private conf = { age: -1, fade: 0, x: 0 };
  private dizzyAmt = 0;
  private cam = { d: 4, tx: 0, ty: 0.7, tz: 0, el: 0.2, az: 0, init: false };
  private v = new Vector3();
  private v2 = new Vector3();
  private warm = true;
  // fight night: the referee, the corners, the venue, the pay-per-view graphics
  private ref: Referee;
  private crew: CornerTeams;
  private venue: Venue;
  private cast = new ChogBroadcast();
  private endPose = new Pose();
  private walkout: [ChogWalkout, ChogWalkout] = ["robe", "robe"];
  /** 1: this one is the favourite on the tale of the tape, and carries the title belt on its walk-out */
  private belt: [number, number] = [0, 0];
  private moodNow = newMood();
  private moodEarlier = newMood();
  private spill0 = new Color();
  private amb0 = new Color();
  /** the referee between rounds eases to his spot from wherever the last show left him */
  private refAt = { x: 0, z: -1.16, yaw: 0, init: false };
  private heads: [Vector3, Vector3] = [new Vector3(), new Vector3()];
  private torsos: [Vector3, Vector3] = [new Vector3(), new Vector3()];

  setReducedMotion(v: boolean) {
    this.tier = { ...this.tier, reducedMotion: v };
  }

  constructor(private tier: Tier) {
    const high = tier.quality === "high";
    // the shared parts, at the stage's quality (mid skips the glove laces: fewer draw calls on phones)
    this.kit = new ChogKit(tier.quality);
    this.set = new RingSet(tier.quality, tier.constrained);
    // the kits' prints at the tier's size (chog/wardrobe.ts), their cloth woven except on phones
    kitDetail.set(high);
    this.fighters = [new ChogFighter(0, this.kit, high), new ChogFighter(1, this.kit, high)];
    this.weave = tier.constrained ? null : weaveNormals();
    for (const f of this.fighters) clothFinish(f.brandMat, f.shortsMat, this.weave);
    this.discs = [new FloorDisc(high ? 0.42 : 0.62), new FloorDisc(high ? 0.42 : 0.62)];
    this.confetti = new Confetti(tier.constrained ? 70 : high ? 180 : 110);
    if (high) this.dust = new Dust(90);
    this.group.add(this.set.group, ...this.fighters.map((f) => f.root), ...this.discs.map((d) => d.mesh), ...this.bars.map((b) => b.mesh), ...this.stam.map((b) => b.mesh), this.star.mesh, this.charge.mesh, this.spray.points, this.canvasDust.points, this.confetti.mesh, this.dizzy.mesh);
    this.keyBase = this.set.key.intensity;
    this.stam[1].mesh.material.uniforms.uMirror.value = 1;
    for (const b of this.stam) {
      b.mesh.scale.set(0.82, 0.55, 1);
      b.mesh.material.uniforms.uColor.value.set("#ffd166");
    }
    if (this.dust) this.group.add(this.dust.points);
    this.ref = new Referee(this.kit, high);
    this.crew = new CornerTeams(tier.quality, tier.constrained);
    this.venue = new Venue(tier.quality, tier.constrained);
    this.group.add(this.ref.root, this.crew.group, this.venue.group);
    // Chog draws its own round and winner cards (broadcast.ts); the shared overlay keeps the rest
    this.overlay.cards = false;
    this.overlay.winCard = false;
    this.group.add(this.overlay.group, this.cast.group);
    const cu = (this.set.crowd.mesh.material as ShaderMaterial).uniforms;
    this.spill0.copy(cu.uSpillCol.value as Color);
    this.amb0.copy(cu.uAmb.value as Color);
    this.bars[1].mesh.material.uniforms.uMirror.value = 1;
    this.recolor(null);
  }

  private recolor(l: Lineup | null) {
    for (const s of [0, 1] as const) {
      const e = l?.entrants[s];
      const c = e?.colors ?? DEFAULT_COLORS[s];
      const id = e?.id ?? DEFAULT_IDS[s];
      const look = lookFor(id);
      this.colors[s] = { ...c };
      this.quirks[s] = look.quirk;
      this.walkout[s] = look.walkout;
      // the fight kit: the fighter's own (chog/outfit.ts), in its corner's red or blue
      this.fighters[s].setColors(c.body, c.accent, look, outfitFor(id, e?.name ?? DEFAULT_NAMES[s], s, c.accent));
      this.bars[s].mesh.material.uniforms.uColor.value.set(c.accent).multiplyScalar(1.25);
    }
    // the favourite on the tale of the tape (the same billing) carries the title belt down the aisle
    const info = this.cardInfo(l, 0);
    const bill = billing(info.chance);
    this.belt = [bill[0] === "FAVOURITE" ? 1 : 0, bill[1] === "FAVOURITE" ? 1 : 0];
  }

  /** fighter's stage x right now: where its body actually is (stance, footwork, a fall, the push-apart) */
  private fighterX(s: 0 | 1) {
    return this.at[s];
  }

  /**
   * Solid bodies: if the poses bring the heads or the bodies closer than their size allows, push the
   * two apart along the fight line (a fighter on the canvas stays put; the one standing gives way).
   */
  private separate(push = true) {
    const [a, b] = this.fighters;
    for (let it = 0; it < (push ? 3 : 0); it++) {
      a.root.updateMatrixWorld(true);
      b.root.updateMatrixWorld(true);
      const ha = a.headWorld(this.v);
      const hb = b.headWorld(this.v2);
      let need = Math.abs(ha.y - hb.y) < 0.5 ? HEAD_GAP - (hb.x - ha.x) : 0;
      const ta = a.torso.getWorldPosition(this.v3);
      const tb = b.torso.getWorldPosition(this.v4);
      if (Math.abs(ta.y - tb.y) < 0.4) need = Math.max(need, BODY_GAP - (tb.x - ta.x));
      if (need <= 0.002) break;
      const fa = this.poses[0].fall > 0.3;
      const fb = this.poses[1].fall > 0.3;
      const share = fa && !fb ? 0 : !fa && fb ? 1 : 0.5;
      a.root.position.x -= need * share;
      b.root.position.x += need * (1 - share);
    }
    for (const s of [0, 1] as const) {
      this.fighters[s].root.updateMatrixWorld(true);
      this.at[s] = this.fighters[s].torso.getWorldPosition(this.v).x;
    }
  }

  /**
   * v3: put the bodies where the move needs them, on top of the poses (after keepInside): along the
   * fight line, up, and one fighter's hips over the other's (a mount, a cover).
   */
  private placeV3(p: Place) {
    for (const s of [0, 1] as const) {
      const r = this.fighters[s].root;
      r.position.x += (s === 0 ? 1 : -1) * p.shift[s];
      r.position.y += p.lift[s];
    }
    const m = p.mount;
    if (m && m.k > 0.001) {
      const A = this.fighters[m.by];
      const D = this.fighters[1 - m.by];
      A.root.updateMatrixWorld(true);
      D.root.updateMatrixWorld(true);
      const a = A.torso.getWorldPosition(this.v);
      const d = D.torso.getWorldPosition(this.v2);
      const sg = m.by === 0 ? 1 : -1;
      A.root.position.x += m.k * (d.x + sg * m.dx - a.x);
      A.root.position.z += m.k * 0.9 * (d.z - a.z);
      A.root.position.y += m.k * m.y;
    }
    // a spot in the ring (moves.ts Spot: the top-rope climb): the root there, turned its way
    for (const s of [0, 1] as const) {
      const sp = p.spot[s];
      if (!sp || sp.k <= 1e-4) continue;
      const r = this.fighters[s].root;
      const sx = sp.x + (s === 0 ? 1 : -1) * r.scale.x * sp.fwd;
      r.position.x += (sx - r.position.x) * sp.k;
      r.position.z += (sp.z - r.position.z) * sp.k;
      r.rotation.y = lerpAngle(r.rotation.y, sp.yaw, sp.k);
    }
    for (const f of this.fighters) f.root.updateMatrixWorld(true);
  }

  private ropeShift: [number, number][] = [[0, 0], [0, 0]];
  /**
   * Keep each body off the ropes (v0.6): a torso that would reach into the side or back ropes (the
   * corner pose stands at the side ropes; a fighter backed up to them) eases to a stop just inside
   * them (OFF_ROPES; a soft limit, so nothing snaps). Staging only: the poses and the moves are
   * untouched. A walker is left alone until it is in the ring (it hops the rope: chog/ropes.ts); a
   * mounted attacker moves with the one it is on.
   */
  private offRopes(walkers: [Walker, Walker] | null, place: Place | null) {
    const O = OFF_ROPES;
    const soft = (v: number, L: number) => {
      const over = v - (L - O.knee);
      return over <= 0 ? v : L - O.knee + O.knee * (1 - Math.exp(-over / O.knee));
    };
    for (const s of [0, 1] as const) {
      const sh = this.ropeShift[s];
      sh[0] = sh[1] = 0;
      const w = walkers ? walkers[s] : null;
      if (w && (!w.shown || w.vault || w.at.z < -ROPE.line || w.at.y < -1e-6)) continue;
      const f = this.fighters[s];
      f.root.updateMatrixWorld(true);
      const p = f.torso.getWorldPosition(this.v);
      const k = f.root.scale.x;
      const L = ROPE.line - ROPE.r - O.body * k - O.gap;
      // up on the ropes (a dive's climb: its staging is the move's own, kept as it was) it is left be
      const free = 1 - smooth(O.lifted[0], O.lifted[1], p.y - O.hipY * k);
      if (free <= 0) continue;
      sh[0] = free * (Math.sign(p.x) * soft(Math.abs(p.x), L) - p.x);
      sh[1] = -p.z > 0 ? free * (-soft(-p.z, L) - p.z) : 0;
    }
    const m = place && place.mount && place.mount.k > 0.001 ? place.mount : null;
    if (m) {
      const a = this.ropeShift[m.by];
      const d = this.ropeShift[1 - m.by];
      a[0] += m.k * (d[0] - a[0]);
      a[1] += m.k * (d[1] - a[1]);
    }
    for (const s of [0, 1] as const) {
      const [dx, dz] = this.ropeShift[s];
      if (dx === 0 && dz === 0) continue;
      const r = this.fighters[s].root;
      r.position.x += dx;
      r.position.z += dz;
      r.updateMatrixWorld(true);
    }
  }

  private envBound: Texture | null = null;
  /**
   * Bind the stage's environment to every material explicitly, so each mirrors its own share of
   * it (three ignores envMapIntensity for materials that only inherit scene.environment).
   */
  bindEnv(env: Texture | null) {
    if (!env || env === this.envBound) return;
    this.envBound = env;
    this.group.traverse((o) => {
      const m = (o as Mesh).material;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        if (!(mat instanceof MeshStandardMaterial) || mat.userData.env === undefined) continue;
        mat.envMap = env;
        mat.envMapIntensity = mat.userData.env as number;
        mat.needsUpdate = true;
      }
    });
  }

  update(camera: PerspectiveCamera, aspect: number, t: number, dtRaw: number, bufferHeight: number, devMs: number | null) {
    const dt = Math.min(dtRaw, 0.1);
    const st = arenaShow.get();
    if (st.lineup !== this.lineup) {
      // a new card between rounds: the new pair walks on in their idle (no getting up recoloured)
      if (this.lineup !== undefined && !st.round) {
        this.warm = true;
        this.conf.fade = 0;
        this.conf.age = -1;
      }
      this.lineup = st.lineup;
      this.recolor(st.lineup);
    }
    // dev only: a hand-made round (chog/demo.ts) or the ring walks, staged in place of the live round
    const demo = DEV ? this.devDemo(devMs) : null;
    const round = demo ? demo.round : st.round && st.round.script.kind === "fight" ? st.round : null;
    const script = round ? fightOf(round.script) : null;
    const plan = script ? fightPlan(script) : null;
    let ms = round ? arenaShow.elapsed() : -1;
    if (round && devMs !== null) ms = devMs;
    if (demo && round) ms = demo.ms;
    const rm = this.tier.reducedMotion;
    // Chog Fight v3 (script v5): its own poses, referee, camera, shake, medal and ending
    const v3 = !!plan?.v3;
    // the real frame (HUD, outro), and the moment the fighters are drawn at (earlier during the replay)
    const real = plan ? fightFrame(plan.script, Math.max(0, ms)) : null;
    const poseMs = real?.replay ? real.replay.ms : ms;
    // every fighter you back is marked; backing both marks both (and lights neither as "the" pick)
    const picks: number[] = (st.picks ?? [st.pick]).filter((p) => p === 0 || p === 1);
    const backed = (s: number) => picks.includes(s);
    const lead = picks.length === 1 ? picks[0] : -1;

    /* fight night: the ring walks, off the time to the bell (unknown in solo play: the room as it is) */
    const devPre = DEV ? (window as Window & { __chogPre?: number }).__chogPre : undefined;
    const toBell = round || (st.game !== "chog-fight" && !demo) ? null : typeof devPre === "number" ? devPre : st.closesAt != null ? st.closesAt - performance.now() : null;
    const pre = round ? null : preShowAt(toBell);
    const walking = !!pre && pre.on && (pre.gone || pre.walkers[0].shown || pre.walkers[1].shown);

    /* poses */
    let sample: ShowSample | null = null;
    if (round && plan) {
      sample = (v3 ? showPosesV3 : showPoses)(this.poses, plan, round.winner, poseMs, t, lead, rm, this.quirks);
    } else if (walking && pre) {
      for (const s of [0, 1] as const) this.walkPose(s, pre.walkers[s], t);
    } else {
      const k = this.warm ? 1 : 1 - Math.exp(-5 * dt);
      for (const s of [0, 1] as const) {
        relax(this.idle[s], t, s, backed(s), this.quirks[s]);
        this.poses[s].lerp(this.idle[s], k);
        this.poses[s].face = this.idle[s].face;
        this.poses[s].eyes = this.idle[s].eyes;
      }
    }
    this.warm = false;
    // the corners between rounds (the stool, the crew), and the walk-out robe
    const cf = sample ? sample.frame : null;
    const corners: [Corner, Corner] = [cornerAt(cf, pre, 0), cornerAt(cf, pre, 1)];
    for (const s of [0, 1] as const) {
      const f = this.fighters[s];
      f.root.rotation.y = YAW0[s];
      f.root.visible = true;
      f.apply(this.poses[s]);
      f.keepInside(this.poses[s]);
      f.sit(corners[s].sit);
      // no award in the ring: the winner's medal goes on after the result is announced
      const w = walking && pre ? pre.walkers[s] : null;
      f.extras(this.walkout[s], w && w.shown ? w.robe : 0, "medal", round ? (v3 && plan ? awardV3(s, round.winner, plan, real) : awardAt(s, round.winner, real)) : 0, this.belt[s]);
    }
    const place = v3 && sample ? (sample as ShowSampleV3).place : null;
    if (place) this.placeV3(place);
    if (walking && pre) {
      for (const s of [0, 1] as const) this.place(s, pre.walkers[s], pre.gone);
    } else this.separate(!place || !place.overlap);
    this.offRopes(walking && pre ? pre.walkers : null, place);
    // v3's ending: the lights, the spots, the pyro (null for v2 and in the rounds)
    const L3: ShowLights | null = v3 && plan && real && round ? lightsV3(plan, real, round.winner) : null;
    for (const s of [0, 1] as const) {
      this.fighters[s].torso.getWorldPosition(this.torsos[s]);
      this.fighters[s].headWorld(this.heads[s]);
    }

    /* floor discs follow the feet; the pick ring glows under the backed fighter */
    for (const s of [0, 1] as const) {
      const d = this.discs[s];
      // the disc sits under the body's middle, wherever the pose has taken it (a KO'd chog included)
      const root = this.fighters[s].root;
      d.mesh.position.x = this.torsos[s].x;
      d.mesh.position.z = this.torsos[s].z;
      d.mesh.position.y = root.position.y + 0.003;
      d.mesh.visible = root.visible;
      const fallen = this.poses[s].fall;
      d.mesh.material.uniforms.uSpread.value = 1;
      d.mesh.scale.setScalar(1 + fallen * 0.5);
      this.pick[s] = damp(this.pick[s], backed(s) ? 1 : 0, 6, dt);
      d.mesh.material.uniforms.uPick.value = this.pick[s];
      d.mesh.material.uniforms.uTime.value = t;
    }
    if (L3 && L3.spot.i > 0.01) {
      // v3's ending: the spots sweeping between them through the suspense, snapping onto the winner
      this.set.pickTarget.position.set(L3.spot.x, 0.6, DECISION.z);
      this.set.pick.position.set(L3.spot.x * 0.6, 4.4, 2.4);
      this.set.pick.intensity = damp(this.set.pick.intensity, L3.spot.i, 9, dt);
    } else if (walking && pre && pre.focus >= 0 && pre.follow > 0.01) {
      // the follow spot on the fighter walking out
      const at = this.torsos[pre.focus as 0 | 1];
      this.set.pickTarget.position.set(at.x, at.y + 0.2, at.z);
      this.set.pick.position.set(at.x * 0.5, 4.6, at.z + 2.4);
      this.set.pick.intensity = 38 * pre.follow;
    } else {
      const picked = lead === 0 || lead === 1 ? (lead as 0 | 1) : null;
      const pickI = picked !== null ? (round ? 14 : 24) * (pre ? pre.ring : 1) : 0;
      this.set.pick.intensity = damp(this.set.pick.intensity, pickI, 5, dt);
      if (picked !== null) {
        const px = this.fighterX(picked);
        this.set.pickTarget.position.set(px, 0.6, 0);
        this.set.pick.position.set(px * 0.6, 4.2, 2.4);
      }
    }

    /* HP bars, the impact star, the shake */
    this.barA = damp(this.barA, round ? 1 : 0, 6, dt);
    let trauma = 0;
    let flash = 0;
    const ev = sample?.ev ?? null;
    if (round && plan && sample && real) {
      for (const s of [0, 1] as const) {
        const u = this.bars[s].mesh.material.uniforms;
        u.uHp.value = real.hp[s] / 100;
        u.uGhost.value = real.hp[s] / 100;
        u.uFlash.value = 0;
      }
      if (!real.replay && ev && (v3 ? damageOf(ev) > 0 && "by" in ev : ev.k === "strike" && ev.out === "hit") && poseMs >= ev.hit && "by" in ev) {
        const def = (1 - ev.by) as 0 | 1;
        const before = ev.i > 0 ? plan.hpAfter[ev.i - 1][def] : 100;
        const u = this.bars[def].mesh.material.uniforms;
        u.uGhost.value = MathUtils.lerp(before, real.hp[def], smooth(0.62, 0.97, sample.w)) / 100;
        u.uFlash.value = Math.exp(-(poseMs - ev.hit) / 90);
      }
      // impact star at the contact point: the latest strike that connected (or met the guard)
      const hitEv = ev && ev.k === "strike" && ev.out !== "dodge" && ev.out !== "miss" ? ev : null;
      if (hitEv && hitEv.k === "strike") {
        const def = (1 - hitEv.by) as 0 | 1;
        const age = (poseMs - hitEv.hit) / 1000;
        const f = this.fighters[def];
        if (hitEv.kind === "kick") f.torso.localToWorld(this.v.set(0, 0.2, 0.15));
        else f.headWorld(this.v);
        if (hitEv.kind === "slam") this.v.y += 0.18;
        this.v.x += (def === 0 ? 1 : -1) * (hitEv.out === "block" ? 0.3 : 0.2);
        this.v.z += 0.12;
        this.star.show(this.v, age, hitEv.out === "block" ? 0.25 : powerOf(hitEv), hitEv.i, camera);
        // sweat off a landed blow, travelling the way the blow did
        if (hitEv.out === "hit") this.spray.show(this.v, age, powerOf(hitEv), hitEv.by === 0 ? 1 : -1, hitEv.i * 0.37, false, bufferHeight);
        else this.spray.show(this.v, -1, 0, 1, 0, false, bufferHeight);
        // the key light flares on a big one
        flash = hitEv.out === "hit" ? Math.max(0, powerOf(hitEv) - 0.6) * Math.exp(-Math.max(0, age) / 0.09) * (age >= 0 ? 1 : 0) : 0;
      } else if (v3 && ev && (ev.k === "flying" || ev.k === "takedown" || ev.k === "ground") && !(ev.k === "flying" && (ev.out === "dodge" || ev.out === "miss"))) {
        // v3: the dive's contact on the chest, the slam on the canvas, each punch on the ground
        const def = (1 - ev.by) as 0 | 1;
        const f = this.fighters[def];
        let at = ev.hit;
        let pw = 0.9;
        if (ev.k === "ground") {
          const ps = groundPunches(ev).filter((x) => x <= poseMs);
          at = ps.length ? ps[ps.length - 1] : poseMs + 1;
          pw = 0.55;
          f.headWorld(this.v);
        } else if (ev.k === "takedown") {
          pw = ev.out === "hit" ? 0.85 + Math.min(0.35, ev.dmg / 40) : 0.3;
          f.torso.getWorldPosition(this.v);
          this.v.y = Math.min(this.v.y, 0.2);
        } else {
          pw = ev.out === "hit" ? 1.05 : 0.35;
          f.torso.localToWorld(this.v.set(0, 0.25, 0.12));
        }
        this.v.z += 0.12;
        const age = (poseMs - at) / 1000;
        this.star.show(this.v, age, pw, ev.i, camera);
        const landed = ev.k === "ground" || ev.out === "hit";
        if (landed) this.spray.show(this.v, age, pw, ev.by === 0 ? 1 : -1, ev.i * 0.37, false, bufferHeight);
        else this.spray.show(this.v, -1, 0, 1, 0, false, bufferHeight);
        flash = ev.k !== "ground" && landed ? Math.max(0, pw - 0.6) * Math.exp(-Math.max(0, age) / 0.09) * (age >= 0 ? 1 : 0) : 0;
      } else {
        this.star.show(this.v, -1, 0, 0, camera);
        this.spray.show(this.v, -1, 0, 1, 0, false, bufferHeight);
      }
      // intent: a power shot loading up glints on the glove that will throw it
      const loadEv = ev && ev.k === "strike" && ev.kind !== "kick" && powerOf(ev) >= 0.85 ? ev : null;
      if (loadEv && loadEv.k === "strike" && !rm) {
        const load = smooth(0.06, 0.3, sample.w) * (1 - smooth(0.4, 0.46, sample.w));
        this.fighters[loadEv.by].gloveWorld(loadEv.kind === "jab", this.v2);
        this.charge.show(this.v2, load > 0.02 ? 0.1 : -1, 0.55 * load, loadEv.i + 3, camera);
      } else this.charge.show(this.v2, -1, 0, 0, camera);
      // canvas dust where a fighter lands
      const dropEv = plan.events.find((e) => e.k === "strike" && (e.down || e.ko) && poseMs >= e.hit + 650 && poseMs < e.hit + 2300);
      // v3: a slam, a dive landing on it (or on the canvas: a dodge, a miss)
      const slamEv = v3 ? plan.events.find((e) => ((e.k === "takedown" && e.out === "hit") || (e.k === "flying" && e.out !== "block")) && poseMs >= e.hit && poseMs < e.hit + 1650) : undefined;
      if (slamEv && "by" in slamEv) {
        const onFloor = slamEv.k === "flying" && slamEv.out !== "hit" ? slamEv.by : 1 - slamEv.by;
        this.fighters[onFloor as 0 | 1].torso.getWorldPosition(this.v3);
        this.v3.y = 0.05;
        this.canvasDust.show(this.v3, (poseMs - slamEv.hit) / 1000, 1, 1, slamEv.i * 0.53, true, bufferHeight);
      } else if (dropEv && dropEv.k === "strike") {
        this.fighters[(1 - dropEv.by) as 0 | 1].torso.getWorldPosition(this.v3);
        this.v3.y = 0.05;
        this.canvasDust.show(this.v3, (poseMs - dropEv.hit - 650) / 1000, 1, 1, dropEv.i * 0.53, true, bufferHeight);
      } else this.canvasDust.show(this.v3, -1, 0, 1, 0, true, bufferHeight);
      trauma = v3 ? traumaV3(plan, poseMs) : traumaAt(plan, poseMs);
      if (real.phase === "ko" && !real.replay) {
        // the body hitting the canvas
        const thud = ms - (plan.koHit + 900);
        if (thud >= 0) trauma += 0.5 * Math.exp(-thud / 200);
      }
      if (real.replay) trauma *= 0.6;
    } else {
      this.star.show(this.v, -1, 0, 0, camera);
      this.charge.show(this.v, -1, 0, 0, camera);
      this.spray.show(this.v, -1, 0, 1, 0, false, bufferHeight);
      this.canvasDust.show(this.v, -1, 0, 1, 0, true, bufferHeight);
    }
    // the ring's lights (down for the walk-outs)
    const ringL = pre ? pre.ring : 1;
    const house = (pre ? pre.house : 1) * (L3 ? L3.house : 1);
    // v3's ending: down for the suspense, a flare at the raise (reduced motion: a softer flare)
    const k3 = L3 ? Math.min(1, L3.key) + (L3.key > 1 ? (L3.key - 1) * (rm ? 0.3 : 1) : 0) : 1;
    this.set.key.intensity = this.keyBase * ringL * k3 * (1 + 0.9 * flash * (rm ? 0.3 : 1));
    this.set.rimA.intensity = this.set.base.rimA * (0.4 + 0.6 * ringL) * (L3 ? 0.5 + 0.5 * Math.min(1, k3) : 1);
    if (this.set.rimB) this.set.rimB.intensity = this.set.base.rimB * (0.4 + 0.6 * ringL) * (L3 ? 0.5 + 0.5 * Math.min(1, k3) : 1);
    this.set.hemi.intensity = this.set.base.hemi * (0.45 + 0.55 * ringL) * (L3 ? 0.55 + 0.45 * Math.min(1, k3) : 1);
    const cu = (this.set.crowd.mesh.material as ShaderMaterial).uniforms;
    (cu.uSpillCol.value as Color).copy(this.spill0).multiplyScalar(house);
    (cu.uAmb.value as Color).copy(this.amb0).multiplyScalar(0.55 + 0.45 * house);
    // the crowd: its mood is a pure function of the plan and the real show clock (it watches the replay live)
    this.v4.set(0.5 * (this.at[0] + this.at[1]), 0.9, 0);
    if (pre && pre.on) {
      // the ring walks: up for each fighter, phones out (Chog only)
      if (pre.focus >= 0) this.v4.copy(this.torsos[pre.focus as 0 | 1]);
      entranceMood(pre, this.moodNow);
      entranceMood(preShowAt(toBell === null ? null : toBell + LAG_MS), this.moodEarlier);
      this.set.crowd.update(this.moodNow, this.moodEarlier, t, this.v4, rm);
    } else this.set.crowd.fight(round ? plan : null, ms, t, this.v4, rm);
    // v3: the hush before a decision's raise (the same for everyone: it never knows the winner)
    const hush = v3 && plan && real ? hushOf(real) : 0;
    if (plan && hush > 0) {
      hushMood(fightMood(plan, ms, this.moodNow), hush);
      hushMood(fightMood(plan, ms - LAG_MS, this.moodEarlier), hush);
      this.set.crowd.update(this.moodNow, this.moodEarlier, ms / 1000, this.v4, rm);
    }

    /* the referee, the corners, the venue */
    this.officials(plan, sample, poseMs, round?.winner ?? 0, pre, corners, t, dt, bufferHeight, rm, L3);
    for (const s of [0, 1] as const) {
      const bar = this.bars[s];
      // the bars step aside for the replay and the winner's card
      const hide = real && ((real.phase === "break" && real.replay) || (real.phase === "ko" && real.koPart !== "count") || (v3 && real.phase === "outro" && real.outro && real.outro.phase !== "bell")) ? 0 : 1;
      bar.mesh.material.uniforms.uAlpha.value = this.barA * hide;
      bar.mesh.visible = this.barA * hide > 0.01;
      bar.mesh.position.set((s === 0 ? -1 : 1) * 0.84, 1.74, 0.1);
      bar.mesh.quaternion.copy(camera.quaternion);
      // the stamina strip under it
      const sb = this.stam[s];
      const su = sb.mesh.material.uniforms;
      su.uAlpha.value = this.barA * hide * 0.9;
      sb.mesh.visible = su.uAlpha.value > 0.01;
      su.uHp.value = su.uGhost.value = sample ? sample.stamina[s] : 1;
      sb.mesh.position.copy(bar.mesh.position);
      sb.mesh.quaternion.copy(camera.quaternion);
      sb.mesh.translateY(-0.068);
      sb.mesh.translateX((s === 0 ? -1 : 1) * 0.056);
    }

    /* dizzy stars over a fighter on the canvas (a knockdown or the KO), gold confetti when the player backed the winner */
    let dizzyOn = -1;
    let dizzyAmt = 0;
    if (round && real && sample) {
      if (real.phase === "ko" && !real.replay) {
        dizzyOn = 1 - round.winner;
        dizzyAmt = smooth(500, 1400, ms - plan!.koHit);
      } else if (!real.replay) {
        for (const s of [0, 1] as const)
          if (sample.stage.down[s] > 0.6 && sample.stage.rise[s] < 0.5) {
            dizzyOn = s;
            dizzyAmt = smooth(0.6, 1, sample.stage.down[s]);
          }
      }
    }
    if (dizzyOn >= 0) {
      this.fighters[dizzyOn].headWorld(this.v2);
      this.v2.y += 0.24;
      this.dizzyAmt = dizzyAmt;
      this.dizzy.update(t, this.v2, this.dizzyAmt);
    } else {
      this.dizzyAmt = damp(this.dizzyAmt, 0, 8, dt);
      this.dizzy.update(t, this.v2, this.dizzyAmt > 0.02 ? this.dizzyAmt : 0);
    }
    if (round && real && real.phase === "ko" && round.won) {
      // a burst at the KO, and another for the winner's moment after the replay
      const celebrate = FIGHT.countMs + FIGHT.replayMs;
      const burst = real.koMs >= celebrate ? plan!.koStart + celebrate + 150 : plan!.koStart + 250;
      this.conf.age = real.replay ? -1 : (ms - burst) / 1000;
      this.conf.fade = 1;
      this.conf.x = round.winner === 0 ? -STANCE_X : STANCE_X;
    } else if (round && real && v3 && plan && real.phase === "outro" && round.won && shown(real, round.winner) >= 0) {
      // v3: a pin win at the bell and again for the celebration; a decision at the raise
      const P = FIGHT_V3.pin;
      const burst = plan.end.how === "decision" ? FIGHT_V3.decision.raiseAt + 120 : real.koMs >= P.bellMs + P.replayMs ? P.bellMs + P.replayMs + 150 : 250;
      this.conf.age = real.replay ? -1 : (real.koMs - burst) / 1000;
      this.conf.fade = 1;
      this.conf.x = this.fighterX(round.winner as 0 | 1);
    } else if (!round) {
      this.conf.fade = damp(this.conf.fade, 0, 5, dt);
      if (this.conf.fade < 0.02) this.conf.age = -1;
    } else this.conf.age = -1;
    this.v.set(this.conf.x, 1.35, 0.05);
    this.confetti.update(this.conf.age, this.v, this.conf.fade);

    if (this.dust) {
      const u = this.dust.points.material.uniforms;
      u.uTime.value = rm ? 0 : t;
      u.uScale.value = bufferHeight * 1.1;
    }

    /* camera: the director's shot, framed for the canvas aspect, shaken on impacts */
    this.direct(camera, aspect, t, dt, ms, real, plan, round?.winner ?? 0, rm, walking ? pre : null);
    const shake = Math.min(1, trauma) ** 2 * (rm ? 0.25 : 1);
    if (shake > 1e-4) {
      const sm = ms > 0 ? ms : 0;
      camera.translateX(0.055 * shake * Math.sin(sm * 0.047));
      camera.translateY(0.04 * shake * Math.sin(sm * 0.061 + 1));
      camera.rotateZ(0.016 * shake * Math.sin(sm * 0.033 + 2));
    }
    this.devCamera(camera);

    /* the broadcast graphics (the knockdown and KO plates keep clear of the fighters) */
    const L = st.lineup;
    const boxes = round && real && (real.phase === "ko" || real.down) ? ([this.bodyBox(camera, 0), this.bodyBox(camera, 1)] as [ScreenBox | null, ScreenBox | null]) : undefined;
    this.overlay.avoidAlso = boxes ? this.refBox(camera) : null;
    this.overlay.update(
      camera,
      round ? real : null,
      ms,
      { names: [L?.entrants[0]?.name ?? "Chog", L?.entrants[1]?.name ?? "Chog"], colors: [this.colors[0].accent, this.colors[1].accent], winner: round?.winner ?? 0 },
      rm,
      boxes,
    );
    this.cast.update(camera, pre && pre.on ? pre : null, round ? real : null, plan, this.cardInfo(L, round?.winner ?? 0), rm);
  }

  /** the lineup's names, colours, pay-outs and chances, for the screen and the graphics */
  private cardInfo(L: Lineup | null, winner: number): CardInfo {
    const e = [L?.entrants[0], L?.entrants[1]];
    const total = L?.total ?? 0;
    return {
      names: [e[0]?.name ?? "Chog", e[1]?.name ?? "Chog"],
      colors: [this.colors[0].accent, this.colors[1].accent],
      odds: [e[0]?.multiplier ?? null, e[1]?.multiplier ?? null],
      chance: [e[0] && total > 0 ? e[0].weight / total : null, e[1] && total > 0 ? e[1].weight / total : null],
      winner,
    };
  }

  /**
   * A fighter on its ring walk: square to its heading (the root turns, so the legs stride where it
   * goes), arms swinging, high knees up the steps, a hop over the top rope, arms up to the crowd,
   * then into the corner pose the bell's first frame starts from (the intro's: chog/pose.ts).
   */
  private walkPose(s: 0 | 1, w: Walker, t: number) {
    const o = this.poses[s];
    const end = this.endPose;
    relax(end, t, s, false, this.quirks[s]);
    end.fwd = -0.2;
    cornerPose(end, 1, t, s, 0);
    if (w.ring >= 1 || !w.shown) {
      o.copy(end);
      return;
    }
    relax(o, t, s, false, this.quirks[s]);
    o.fwd = o.back = o.turn = 0;
    o.look = 0;
    o.hy *= 0.3;
    const g = w.gait;
    const sw = Math.sin(w.stride * 7.4);
    const amp = 0.5 + 0.45 * w.climb;
    o.lN = amp * g * sw - 0.35 * w.climb;
    o.lF = -amp * g * sw - 0.35 * w.climb;
    o.lift = 0.03 * g * Math.abs(sw);
    o.aN.pitch = -0.4 - 0.42 * g * sw;
    o.aF.pitch = -0.4 + 0.42 * g * sw;
    o.lean += 0.06 * g;
    if (w.vault) {
      // over the top rope (chog/ropes.ts): the gloves on the rope, the spring, legs out to the sides, the landing
      const h = w.vault;
      const v = vaultPose(h, w.at.y + h.h, ropeY(2, w.at.x), this.fighters[s].root.scale.x);
      o.lean += v.lean;
      o.sq *= v.sq;
      o.legSpread += v.legSpread;
      o.lN = o.lF = v.legPitch;
      o.aN.pitch = o.aF.pitch = v.armPitch;
      o.aN.spread += v.armSpread;
      o.aF.spread += v.armSpread;
      o.hp += -0.15 * h.plant + 0.12 * h.crouch;
      if (h.air > 0.3) o.face = EXPR.focus;
    }
    // playing to the crowd
    const p = w.pose;
    o.aN.pitch += p * (-2.75 - o.aN.pitch);
    o.aF.pitch += p * (-2.85 - o.aF.pitch);
    o.aN.spread += p * (0.6 - o.aN.spread);
    o.aF.spread += p * (0.55 - o.aF.spread);
    o.hp += p * (-0.2 - o.hp);
    if (p > 0.3 || g > 0.2) o.face = EXPR.grin;
    if (w.ring > 0) o.lerp(end, w.ring);
  }

  /**
   * Put a walking fighter where its walk is: the body at the walker's spot facing its way (the root
   * turned so the pose's turn is undone), handing off to the intro's placement as `ring` reaches 1.
   * Backstage (not shown) it is hidden once the house is dark.
   */
  private place(s: 0 | 1, w: Walker, gone: boolean) {
    const f = this.fighters[s];
    f.root.visible = w.shown || !gone;
    if (!w.shown) {
      f.root.updateMatrixWorld(true);
      return;
    }
    const sg = s === 0 ? 1 : -1;
    const p = this.poses[s];
    const k = f.root.scale.x;
    const y0 = YAW0[s];
    const home = s === 0 ? -STANCE_X : STANCE_X;
    // where the corner pose puts the body (the hand-off target), scaled like the root
    const cbx = sg * this.endPose.back;
    const cbz = this.endPose.fwd;
    const cx = home + k * (cbx * Math.cos(y0) + cbz * Math.sin(y0));
    const cz = k * (-cbx * Math.sin(y0) + cbz * Math.cos(y0));
    const px = MathUtils.lerp(w.at.x, cx, w.ring);
    const pz = MathUtils.lerp(w.at.z, cz, w.ring);
    const r = w.yaw + sg * p.turn;
    const ox = sg * p.back;
    const oz = p.fwd;
    f.root.rotation.y = r;
    f.root.position.set(px - k * (ox * Math.cos(r) + oz * Math.sin(r)), w.at.y + (w.vault ? w.vault.h : 0), pz - k * (-ox * Math.sin(r) + oz * Math.cos(r)));
    f.root.updateMatrixWorld(true);
    this.at[s] = f.torso.getWorldPosition(this.v).x;
  }

  /** the referee, the corner teams and the venue for this frame */
  private officials(plan: FightPlan | null, sample: ShowSample | null, poseMs: number, winner: number, pre: PreFrame | null, corners: [Corner, Corner], t: number, dt: number, bufferHeight: number, rm: boolean, show: ShowLights | null = null) {
    const bodies: [Body, Body] = [0, 1].map((s) => ({ x: this.torsos[s].x, z: this.torsos[s].z, hx: this.heads[s].x, hz: this.heads[s].z })) as [Body, Body];
    const R = this.refAt;
    if (plan && sample && plan.v3) {
      // v3: the pin count on his knees, a pin win's hand, a decision's ceremony
      const r = refereeV3(plan, sample.frame, poseMs, winner, bodies);
      Object.assign(R, { x: r.pose.x, z: r.pose.z, yaw: r.pose.yaw, init: true });
      this.ref.apply(r.pose, poseMs, 0, r.extra);
    } else if (plan && sample) {
      const rp = refereeAt(plan, sample.frame, poseMs, winner, bodies);
      Object.assign(R, { x: rp.x, z: rp.z, yaw: rp.yaw, init: true });
      this.ref.apply(rp, poseMs);
    } else {
      const rp = refereePre(pre ?? preShowAt(null), t);
      if (pre && pre.on) Object.assign(R, { x: rp.x, z: rp.z, yaw: rp.yaw, init: true });
      else if (!R.init) Object.assign(R, { x: rp.x, z: rp.z, yaw: rp.yaw, init: true });
      else {
        // between rounds: walk back to his spot from wherever the last show left him
        const k = 1 - Math.exp(-2.2 * dt);
        const moving = Math.hypot(rp.x - R.x, rp.z - R.z);
        R.x += (rp.x - R.x) * k;
        R.z += (rp.z - R.z) * k;
        R.yaw += (rp.yaw - R.yaw) * k;
        rp.gait = Math.min(1, moving * 3);
      }
      rp.x = R.x;
      rp.z = R.z;
      rp.yaw = R.yaw;
      this.ref.apply(rp, t * 1000);
    }
    this.crew.update(corners, this.heads, this.torsos, [cornerYaw(0), cornerYaw(1)], plan ? poseMs / 1000 : t);
    const L = arenaShow.get().lineup;
    const walker = pre && pre.focus >= 0 ? this.torsos[pre.focus as 0 | 1] : null;
    this.venue.update(pre && pre.on ? pre : null, this.cardInfo(L, winner), walker, bufferHeight, rm, show);
  }

  private boxPts = [new Vector3(), new Vector3(), new Vector3()];
  /** a fighter's extent on screen: head (with its spikes), body and feet */
  private bodyBox(camera: PerspectiveCamera, s: number): ScreenBox | null {
    const f = this.fighters[s];
    f.root.updateMatrixWorld(true);
    const k = f.root.scale.x;
    const [h, t, r] = this.boxPts;
    f.headWorld(h);
    f.torso.getWorldPosition(t);
    f.root.getWorldPosition(r);
    return screenBox(camera, [
      { p: h, r: 0.4 * k },
      { p: t, r: 0.36 * k },
      { p: r, r: 0.16 * k },
    ]);
  }

  /** the referee's extent on screen: the count is his, so the plates shouldn't sit on his face */
  private refBox(camera: PerspectiveCamera): ScreenBox | null {
    if (!this.ref.root.visible) return null;
    this.ref.root.updateMatrixWorld(true);
    const [h, t, r] = this.boxPts;
    this.ref.headWorld(h);
    this.ref.torsoWorld(t);
    this.ref.root.getWorldPosition(r);
    return screenBox(camera, [
      { p: h, r: 0.34 },
      { p: t, r: 0.3 },
      { p: r, r: 0.14 },
    ]);
  }

  private shotKey = -1;
  /** the camera: the director picks the shot; a new shot cuts, a held one eases and drifts */
  private direct(camera: PerspectiveCamera, aspect: number, t: number, dt: number, ms: number, f: FightFrame | null, plan: FightPlan | null, winner: number, rm: boolean, pre: PreFrame | null = null) {
    const tanH = Math.tan(MathUtils.degToRad(camera.fov / 2));
    const fit = (halfH: number, halfW: number) => Math.max(halfH / tanH, halfW / (tanH * aspect));
    const narrow = MathUtils.clamp((1.5 - aspect) / 0.35, 0, 1);
    let d = Math.max(1.1 / tanH, 1.66 / (tanH * aspect));
    let tx = 0;
    let ty = 0.88;
    let el = 0.2;
    let az = rm ? 0 : 0.07 * Math.sin(t * 0.16);
    let lam = 2;
    let key = -1;
    let tz = 0;
    if (pre && pre.shot.kind !== "betting" && !f) {
      // the ring walks: the hall, the tunnel, a crane down the aisle, the steps, the pose, the face-off
      const sh = pre.shot;
      key = sh.key;
      lam = 2.6;
      const at = sh.focus >= 0 ? this.torsos[sh.focus as 0 | 1] : null;
      const sx = sh.focus === 0 ? -1 : 1;
      const drift = rm ? 0 : sh.since / 1000;
      switch (sh.kind) {
        case "venue": {
          const a = smooth(0, 4000, sh.since);
          d = fit(2.0, 3.1) * (1.04 - 0.06 * a);
          ty = 0.55;
          tz = -1.9;
          el = 0.42 - 0.08 * a;
          az = rm ? 0 : 0.1 * Math.sin(drift * 0.3);
          break;
        }
        case "tunnel":
          // from over the ring, down the aisle to the tunnel and the screen above it
          d = fit(1.3, 1.25) * (1 - 0.03 * Math.min(1.5, drift));
          ty = 0.75;
          tz = -4.7;
          el = 0.24;
          az = 0;
          break;
        case "aisle":
          // a crane ahead of the fighter, tracking it to the ring
          if (at) {
            tx = at.x * 0.6;
            ty = at.y + 0.2;
            tz = at.z + 0.5;
          }
          d = fit(1.2, 1.45);
          el = 0.52;
          az = sx * 0.2;
          lam = 3.5;
          break;
        case "steps": {
          // over the top rope (entrance.ts WALK.ropes): back off a little and aim lower so the hop stays in frame
          const v = sh.focus >= 0 ? pre.walkers[sh.focus as 0 | 1].vault : null;
          const hop = v ? Math.sin(Math.PI * v.u) : 0;
          if (at) {
            tx = at.x * 0.85;
            ty = at.y + 0.25 - 0.12 * hop;
            tz = at.z;
          }
          d = fit(0.85, 1.0) * (1 + 0.3 * hop);
          el = 0.2;
          // head-on through the ring: from wider round, the back corner post hides the climb and
          // the side rope runs past the lens
          az = rm ? 0 : sx * 0.04 * Math.min(2, drift);
          lam = 3.5;
          break;
        }
        case "ringPose":
          if (at) {
            tx = at.x * 0.9;
            ty = at.y + 0.15;
            tz = at.z * 0.6;
          }
          d = fit(0.82, 0.9);
          el = 0.08;
          az = -sx * 0.22;
          lam = 3.5;
          break;
        case "faceoff":
          // exactly the bell's opening shot (the intro's "open" at its first frame): no cut at the bell
          d *= 1.22;
          el = 0.3;
          az = 0.32;
          break;
      }
    } else if (f && plan) {
      const shot: ShotV3 = plan.v3 ? shotV3(plan, f, ms, winner) : shotAt(plan, f, ms, winner);
      key = shot.key;
      lam = 3.2;
      const mid = 0.5 * (this.fighterX(0) + this.fighterX(1));
      const fx = shot.focus >= 0 ? this.fighterX(shot.focus as 0 | 1) : mid;
      const drift = rm ? 0 : shot.since / 1000;
      switch (shot.kind) {
        case "open": {
          const a = smooth(0, FIGHT.introMs, shot.since);
          d *= 1.22 - 0.24 * a;
          el = 0.3 - 0.1 * a;
          az = 0.32 * (1 - a);
          break;
        }
        case "wide":
          d *= 0.98 - 0.012 * Math.min(4, drift);
          tx = 0.3 * mid;
          az = shot.side * 0.16 + (rm ? 0 : 0.012 * drift);
          break;
        case "punch":
          // low and close on the one getting hit, from the hitter's side of the ring
          d = fit(0.78, 1.25) * (1 - 0.04 * Math.min(1.5, drift));
          tx = fx * 0.6 + mid * 0.4;
          ty = 0.95;
          el = 0.05;
          az = (shot.focus === 1 ? -0.3 : 0.3) * (1 - 0.3 * narrow);
          break;
        case "two":
          d = fit(0.66, 0.92);
          tx = mid;
          ty = 0.9;
          el = 0.12;
          az = shot.side * 0.34;
          break;
        case "down": {
          // the fighter on the canvas AND the one standing over / walking off to the neutral corner:
          // nobody leaves the frame while the count runs and through the get-up
          const fl = this.fighterX(shot.focus as 0 | 1);
          const up = this.fighterX((1 - shot.focus) as 0 | 1);
          this.v.x = fl;
          const half = Math.abs(up - fl) / 2 + 0.62;
          d = fit(0.72, Math.max(0.95, half));
          tx = 0.62 * (fl + up) / 2 + 0.38 * fl;
          ty = 0.5;
          el = 0.36;
          // always from the ring's middle side, so a corner post never blocks the view
          az = (this.v.x < 0 ? 0.3 : -0.3) + (rm ? 0 : 0.04 * drift);
          break;
        }
        case "corner": {
          // from inside the ring, looking into the corner
          const cx = shot.focus === 0 ? -1.3 : 1.3;
          d = fit(0.62, 0.72);
          tx = cx * 0.85;
          ty = 0.85;
          el = 0.12;
          az = (shot.focus === 0 ? 0.5 : -0.5) + (rm ? 0 : (shot.focus === 0 ? -1 : 1) * 0.03 * drift);
          break;
        }
        case "ko": {
          // the count: low over the loser on the canvas
          this.fighters[shot.focus as 0 | 1].torso.getWorldPosition(this.v);
          const a = smooth(0, 1800, shot.since);
          // the loser out cold, with the winner in the same frame
          const wx = this.fighterX((1 - shot.focus) as 0 | 1);
          const half = Math.abs(wx - this.v.x) / 2 + 0.6;
          d = fit(0.7, Math.max(1.0, half)) * (1.08 - 0.08 * a);
          tx = 0.65 * (this.v.x + wx) / 2 + 0.35 * this.v.x;
          ty = 0.45;
          el = 0.34;
          az = this.v.x < 0 ? 0.35 : -0.35;
          break;
        }
        case "replay": {
          // side-on and close, slowly orbiting, the punch in slow motion
          const a = smooth(0, FIGHT.replayMs, shot.since);
          // close, but both fighters always in: the one throwing it and the one taking it
          d = fit(0.56, Math.max(0.82, Math.abs(this.fighterX(1) - this.fighterX(0)) / 2 + 0.55));
          tx = mid;
          ty = 0.95;
          el = 0.04;
          // from behind the one who threw it (the other one is the shot's focus)
          // (more from the side on a narrow stage: from further back, a corner post would be in the way)
          az = ((shot.focus === 1 ? -0.7 : 0.7) + (shot.focus === 1 ? 1 : -1) * 0.3 * a) * (1 - 0.6 * narrow);
          break;
        }
        case "takedown": {
          // v3: tight and low on the shot and the slam, both in
          const fl = this.fighterX(shot.focus as 0 | 1);
          const up = this.fighterX((1 - shot.focus) as 0 | 1);
          const half = Math.abs(up - fl) / 2 + 0.55;
          d = fit(0.62, Math.max(0.85, half)) * (1 - 0.05 * Math.min(1, drift));
          tx = 0.5 * (fl + up);
          ty = 0.6;
          el = 0.1;
          az = shot.side * 0.3 * (1 - 0.3 * narrow);
          lam = 4;
          break;
        }
        case "mat": {
          // v3: low over the canvas: the one underneath, the one on top, the referee on his knees
          this.fighters[shot.focus as 0 | 1].torso.getWorldPosition(this.v);
          d = fit(0.62, 1.0) * (1.04 - 0.04 * Math.min(1, drift));
          tx = this.v.x;
          ty = 0.34;
          el = 0.3;
          az = this.v.x < 0 ? 0.32 : -0.32;
          break;
        }
        case "flying": {
          // v3: low and looking up at the dive, the ropes and the one waiting both in
          const half = Math.abs(this.fighterX(1) - this.fighterX(0)) / 2 + 0.9;
          d = fit(0.98, Math.max(1.25, half));
          tx = mid;
          ty = 0.92;
          el = -0.05;
          az = shot.side * 0.22;
          // up its corner (v6 off the top rope; v0.6 every plain dive off the second rope): higher and
          // wider, toward its corner, the climber and the one waiting both in
          const top = plan ? plan.events.find((e) => e.k === "flying" && e.by === shot.focus && ms >= e.start && ms < e.hit + 900) : undefined;
          if (top && top.k === "flying") {
            const w = smooth(top.start, top.start + 500, ms) * (1 - smooth(top.hit + 150, top.hit + 750, ms));
            const cx = (top.by === 0 ? -1 : 1) * 1.2;
            d += (fit(1.55, Math.max(1.6, Math.abs(cx - this.fighterX(top.by === 0 ? 1 : 0)) / 2 + 0.75)) - d) * w;
            tx += ((cx + this.fighterX(top.by === 0 ? 1 : 0)) / 2 - tx) * w;
            ty += ((top.top ? 1.36 : 1.12) - ty) * w;
            tz += (-0.5 - tz) * w;
            el += (0.03 - el) * w;
            az += (-(top.by === 0 ? -1 : 1) * 0.12 - az) * w;
          }
          break;
        }
        case "centre": {
          // v3: the decision: both and the referee, square on, slowly in
          const a = rm ? 0 : smooth(0, 7800, shot.since);
          d = fit(0.8, 1.3) * (1.02 - 0.06 * a);
          tx = 0;
          ty = 0.82;
          tz = DECISION.z;
          el = 0.14;
          az = 0;
          break;
        }
        case "suspense": {
          // v3: closer and lower through the suspense, still square on (it gives nothing away)
          const a = rm ? 0 : smooth(0, 2200, shot.since);
          d = fit(0.64, 1.08) * (1.04 - 0.08 * a);
          tx = 0;
          ty = 0.9;
          tz = DECISION.z;
          el = 0.05;
          az = 0;
          break;
        }
        case "raise": {
          // v3: the hand raised: in on the winner, low
          const wx = shot.focus >= 0 ? this.fighterX(shot.focus as 0 | 1) : 0;
          const a = rm ? 1 : smooth(0, 1100, shot.since);
          d = fit(0.82, 1.0) * (1.08 - 0.14 * a);
          tx = wx * 0.75;
          ty = 1.0;
          tz = 0.06;
          el = 0.03;
          az = wx < 0 ? 0.22 : -0.22;
          lam = 4;
          break;
        }
        case "hero": {
          // low angle on the winner, pushing in
          const a = smooth(0, 2600, shot.since);
          // the winner low in frame, under the "WINS" card
          d = fit(1.0, 0.95) * (1.06 - 0.08 * a);
          tx = fx * 0.85;
          ty = 1.12;
          el = 0.04;
          az = fx < 0 ? 0.28 : -0.28;
          break;
        }
      }
      // the final flurry: the wide pushes in a touch
      if (shot.kind === "wide" && f.round === f.rounds && f.roundLeftMs < 5000) d *= 0.93;
    }
    const C = this.cam;
    const cut = key !== this.shotKey;
    this.shotKey = key;
    // reduced motion still cuts (a cut is not motion): easing between shots on the wall clock while
    // the show runs 2.5x faster left a fighter out of frame for seconds after a knockdown
    // dev only: `window.__chogSnap` puts the camera straight on its mark (stills with a held clock)
    const snap = DEV && !!(window as Window & { __chogSnap?: boolean }).__chogSnap;
    if (!C.init || (cut && key >= 0) || snap) {
      Object.assign(C, { d, tx, ty, tz, el, az, init: true });
    } else {
      C.d = damp(C.d, d, lam, dt);
      C.tx = damp(C.tx, tx, lam, dt);
      C.ty = damp(C.ty, ty, lam, dt);
      C.tz = damp(C.tz, tz, lam, dt);
      C.el = damp(C.el, el, lam, dt);
      C.az = damp(C.az, az, lam, dt);
    }
    camera.position.set(C.tx + Math.sin(C.az) * Math.cos(C.el) * C.d, C.ty + Math.sin(C.el) * C.d, C.tz + Math.cos(C.az) * Math.cos(C.el) * C.d);
    camera.lookAt(C.tx, C.ty, C.tz);
  }

  private demoAt = { key: "", t0: 0 };
  /**
   * Dev only (chog/demo.ts): `window.__chogDemo` = a DEMOS key stages that hand-made round in place
   * of the live one (its clock loops, or holds at `__chogT`); "pre" stages the ring walks at
   * `__chogPre` even while a round is live. Null when off.
   */
  private devDemo(devMs: number | null): { round: (ShowState["round"] & object) | null; ms: number } | null {
    const w = window as Window & { __chogDemo?: string; __chogDemoPlan?: unknown };
    const key = w.__chogDemo;
    if (!key) return null;
    if (key === "pre") return { round: null, ms: -1 };
    const s = DEMOS[key];
    if (!s) return null;
    if (this.demoAt.key !== key) {
      this.demoAt = { key, t0: performance.now() };
      w.__chogDemoPlan = fightPlan(s).events.map((e) => `${e.i} ${e.k}${"kind" in e ? ` ${e.kind}` : ""}${"out" in e && e.out ? ` ${e.out}` : ""}${"top" in e && e.top ? " TOP" : ""} start ${e.start} hit ${e.hit} end ${e.end}`);
    }
    const total = fightPlan(s).total + 2500;
    const ms = devMs ?? (performance.now() - this.demoAt.t0) % total;
    // a KO or a pin is won by whoever threw the last move
    const last = s.rounds[s.rounds.length - 1].events.at(-1);
    const winner = last && "by" in last ? last.by : 0;
    return { round: { script: s, winner, startedAt: this.demoAt.t0, speed: 1, won: false }, ms };
  }

  /**
   * dev only: `?ccam=face0|face1` frames a chog's face for close-up checks; `window.__chogEye =
   * [x, y, z, tx, ty, tz]` puts the camera at (x, y, z) looking at (tx, ty, tz) (ring metres)
   */
  private devCamera(camera: PerspectiveCamera) {
    if (!DEV) return;
    const eye = (window as Window & { __chogEye?: number[] }).__chogEye;
    if (eye && eye.length === 6) {
      camera.position.set(eye[0], eye[1], eye[2]);
      camera.lookAt(eye[3], eye[4], eye[5]);
      return;
    }
    if (!DEV_CAM) return;
    const f = this.fighters[DEV_CAM === "face1" ? 1 : 0];
    f.headWorld(this.v);
    const s = DEV_CAM === "face1" ? -1 : 1;
    camera.position.set(this.v.x + s * 0.32, this.v.y + 0.06, this.v.z + 1.05);
    camera.lookAt(this.v.x, this.v.y - 0.04, this.v.z);
  }

  /**
   * v0.6 power boost (ui/three/boost/BoostFx): fighter i's body centre in world space, written into
   * `out`: its hips (the torso's pivot) raised to half BOOST_BODY.height over its feet, so the aura's
   * floor (the centre less half the height) sits under its feet, on the canvas, up on the ropes or
   * lifted in a slam (never below the canvas). Allocation-free (called in the frame loop).
   */
  fighterWorld(i: 0 | 1, out: Vector3): Vector3 {
    const f = this.fighters[i];
    f.torso.getWorldPosition(out);
    out.y = Math.max(BOOST_BODY.height / 2, out.y + BOOST_BODY.height / 2 - OFF_ROPES.hipY * f.root.scale.y);
    return out;
  }

  private counted: WebGLRenderer | null = null;
  /**
   * Dev only: draw calls of the last whole frame (scene, shadow pass and every post pass). The
   * renderer's counters reset per render() call, so they accumulate here and reset once a frame.
   */
  drawCalls(gl: WebGLRenderer): number {
    this.counted = gl;
    gl.info.autoReset = false;
    const n = gl.info.render.calls;
    gl.info.reset();
    return n;
  }

  dispose() {
    if (this.counted) this.counted.info.autoReset = true;
    this.counted = null;
    this.set.dispose();
    this.fighters.forEach((f) => f.dispose());
    this.weave?.knit.dispose();
    this.weave?.satin.dispose();
    this.kit.dispose();
    this.bars.forEach((b) => b.dispose());
    this.discs.forEach((d) => d.dispose());
    this.star.dispose();
    this.charge.dispose();
    this.spray.dispose();
    this.canvasDust.dispose();
    this.stam.forEach((b) => b.dispose());
    this.confetti.dispose();
    this.dizzy.dispose();
    this.dust?.dispose();
    this.overlay.dispose();
    this.ref.dispose();
    this.crew.dispose();
    this.venue.dispose();
    this.cast.dispose();
  }
}
