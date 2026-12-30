/**
 * Moncock Fight's world: the pit, two Moncocks, the lights, the particles and the camera, built
 * once per tier and driven by one update() per frame from the scene's useFrame.
 *
 * The show is read straight from `arenaShow` (no React state per frame): fightFrame() of the
 * round's script at arenaShow.elapsed() places everybody (three rounds of strikes, blocks, slips,
 * clinches, knockdowns; the corners in the breaks; the KO, its slow-motion replay and the
 * celebration), so the 3D show ends exactly when the shell expects. The camera follows the shared
 * director's shot list (fight/director.ts); the round card, count and callouts are the shared
 * overlay. One-shot effects fire on state edges (a contact passing, keyed per event), and
 * particles are functions of the show clock from their spawn time.
 */
import {
  Color,
  Frustum,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  RingGeometry,
  SpotLight,
  Vector3,
  type Camera,
  type ShaderMaterial,
  type Texture,
  type WebGLRenderer,
} from "three";
import { ARENA_GAMES } from "../../../config";
import { arenaShow, type ShowState } from "../../showStore";
import { FIGHT, eventIndexAt, fightFrame, fightOf, fightPlan, type FightPlan, type TimedEvent } from "../../timeline";
import type { BlowKind } from "../../../engine";
import { staminaAt } from "../fight/stamina";
import { shotAt, stagingAt, traumaAt } from "../fight/director";
import { FightOverlay, screenBox, type ScreenBox } from "../fight/overlay";
import { CORNER_LIT, lookFor, type Quirk } from "../looks";
import { shiftHsl } from "./materials";
import { buildPitEnv } from "./env";
import { buildFx } from "./fx";
import { PIT_R, buildPit, hpRingMaterial } from "./pit";
import { HIT_T, HOLD_END, LIE_BACK, LIE_X, applyPose, attack, block, circle, clinch, corner, crow, dodge, flinch, floored, guard, hitStop, idle, koLose, koWin, newPose, react, read, struck, telegraph, whiff, type Pose } from "./pose";
import { ARM_REST, GLOVE, buildRooster, type Rooster } from "./rooster";
import { bodyDetail, carpetTexture, eyeTexture, featherNormal, headbandTexture, lockupTexture, padTexture, sandTextures, stripeTexture, tuftNormal } from "./textures";
import { Bag, clamp01, easeIn, easeInOut, lerp, seg, smooth } from "./util";
import { measure, minGap, newVolumes, pushNeeded } from "./body";

const ROSTER = ARENA_GAMES["moncock-fight"].roster;
const DEFAULT_COLORS = [ROSTER[0].colors, ROSTER[6].colors];
const DEFAULT_IDS = [ROSTER[0].id, ROSTER[6].id];
/** where each fighter stands (world x) and which way "toward the opponent" is */
const BASE_X = [-0.82, 0.82];
const DIR = [1, -1];
/** facing the opponent, turned ~25° toward the camera */
const YAW = [Math.PI / 2 - 0.44, -(Math.PI / 2 - 0.44)];
/** the arm on the camera side leads (jabs): local −x for the left fighter, +x for the right */
const LEAD = [1, 0];
/** the striking glove's turn toward the opponent (shoulder yaw, rad): they stand turned to the camera */
const AIM = [0.4, -0.4];
const GOLD = new Color("#ffb53d");
const PINK = new Color("#ffc4ea");
const BLOCK_BLUE = new Color("#bcd2ff");
const UP = new Vector3(0, 1, 0);
/** how much of the half-frame a bird that must be seen may use (the rest absorbs the camera's easing) */
const FRAME_MARGIN = 0.8;

/** how far from the pit's centre a bird's root may go (inside the rail, with its body) */
const PIT_INNER = PIT_R * Math.cos(Math.PI / 8) - 0.45;
/** how much a blow loads up before it goes: by kind, less inside a combination, more for the big ones */
const LOAD: Record<BlowKind, number> = { jab: 0.35, hook: 0.6, kick: 0.75, slam: 0.95 };
type Strike = Extract<TimedEvent, { k: "strike" }>;
const powerOf = (e: Strike) => LOAD[e.kind] * (e.combo ? 0.55 : 1) + (e.down || e.ko ? 0.35 : 0) + (e.out === "hit" ? Math.min(0.25, e.dmg / 50) : 0);

/**
 * Who is about to throw at show ms, and how loaded they are: the blow's own wind-up, and before
 * a fresh (non-combination) blow, a read-able set-up in the last few hundred ms of the beat
 * before it. A power blow also gets a glint on the glove. Pure in (plan, ms).
 */
function intentAt(plan: FightPlan, ms: number): { by: number; kind: BlowKind; load: number; pw: number; glint: number } | null {
  const i = eventIndexAt(plan, ms);
  if (i < 0) return null;
  let best: { by: number; kind: BlowKind; load: number; pw: number; glint: number } | null = null;
  const e = plan.events[i];
  if (e.k === "strike") {
    const u = clamp01((ms - e.start) / Math.max(1, e.d));
    const pw = powerOf(e);
    const load = smooth(seg(u, 0, 0.18)) * (1 - smooth(seg(u, 0.27, 0.4)));
    const glint = pw >= 0.8 ? Math.sin(Math.PI * seg(u, 0.08, 0.32)) * Math.min(1, pw - 0.3) : 0;
    best = { by: e.by, kind: e.kind, load, pw, glint };
  }
  const n = plan.events[i + 1];
  if (n && n.k === "strike" && !n.combo) {
    const pw = powerOf(n);
    const lead = 160 + 300 * pw;
    const pre = smooth(clamp01(1 - (n.start - ms) / lead));
    // a fresh blow straight after the other's (a counter) has no time to set: keep it short
    const room = e.k === "strike" && e.by !== n.by ? 0.5 : 1;
    if (pre * room > (best?.load ?? 0)) best = { by: n.by, kind: n.kind, load: pre * room, pw, glint: 0 };
  }
  return best;
}

export type WorldOpts = { quality: "high" | "mid"; constrained: boolean };

export function createMoncockWorld(opts: WorldOpts) {
  const bag = new Bag();
  const high = opts.quality === "high";
  const group = new Group();

  // textures: small, painted once, shared
  const feather = bag.add(featherNormal(256));
  feather.repeat.set(3.2, 2.6);
  const sand = sandTextures(opts.constrained ? 256 : 512);
  bag.add(sand.map);
  bag.add(sand.bump);
  const tx = { feather, body: bag.add(bodyDetail()), eye: bag.add(eyeTexture()), stripes: bag.add(stripeTexture()), band: bag.add(headbandTexture(opts.constrained ? 1 : 2)) };
  tx.stripes.repeat.set(1, 3);
  const pit = buildPit({ sandMap: sand.map, sandBump: sand.bump, tuft: bag.add(tuftNormal(256)), carpet: bag.add(carpetTexture()), lockup: bag.add(lockupTexture(opts.constrained ? 1024 : 2048)), pads: bag.add(padTexture(opts.constrained ? 1 : 2)) }, bag, opts);
  group.add(pit.group);

  // fighters
  const birds: Rooster[] = ([0, 1] as const).map((i) => buildRooster(tx, bag, high, i)) as Rooster[];
  const poses: Pose[] = [newPose(), newPose()];
  birds.forEach((b) => group.add(b.root));

  // HP rings under each fighter
  const ringGeo = bag.add(new RingGeometry(0.0, 0.66, 96, 1));
  const rings: { mesh: Mesh; mat: ShaderMaterial }[] = [0, 1].map((i) => {
    const mat = hpRingMaterial(bag);
    const mesh = new Mesh(ringGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(BASE_X[i], 0.014, 0);
    mesh.renderOrder = 2;
    group.add(mesh);
    return { mesh, mat };
  });

  // ── lights: fixed per tier at mount (never mounted/unmounted later; intensities animate) ──
  // a hard key and strong coloured rims against a lower fill: contrast that models the birds
  const KEY_I = high ? 70 : 62;
  const FILL_I = 2.4;
  const RIM_PINK_I = high ? 10 : 12;
  const RIM_VIOLET_I = 15;
  const key = new SpotLight("#ffd8b0", KEY_I, 9, 0.62, 0.55, 2);
  key.position.set(0, pit.lampY - 0.05, 0.25);
  key.target.position.set(0, 0, 0.1);
  if (high) {
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.025;
    key.shadow.radius = 4;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 6;
  }
  group.add(key, key.target);
  const keyLight = key;
  const rimPink = new PointLight("#ff4fb8", RIM_PINK_I, 10, 2);
  rimPink.position.set(-2.6, 2.2, -2.4);
  group.add(rimPink);
  let rimViolet: PointLight | null = null;
  if (!opts.constrained) {
    rimViolet = new PointLight("#7d6bff", RIM_VIOLET_I, 10, 2);
    rimViolet.position.set(2.7, 2.3, -2.2);
    group.add(rimViolet);
  }
  // a low warm fill from the camera side so faces read
  const fill = new PointLight("#ffc89a", FILL_I, 12, 2);
  fill.position.set(0, 1.6, 4.2);
  group.add(fill);
  // the "your pick" spot: gold, from the front, eased onto the backed fighter
  const pickSpot = new SpotLight("#ffbf5a", 0, 9, 0.24, 0.65, 2);
  pickSpot.position.set(0, 3.6, 3.2);
  group.add(pickSpot, pickSpot.target);
  // the win light: a warm gold pulse over the winner (high and mid desktop only)
  let winLight: PointLight | null = null;
  if (!opts.constrained) {
    winLight = new PointLight("#ffc060", 0, 6, 2);
    winLight.position.set(0, 2.2, 0.8);
    group.add(winLight);
  }

  // particles
  const fx = buildFx(bag, opts);
  group.add(...fx.objects);

  // ── environment for every PBR material (bound per material so envMapIntensity counts) ──
  let env: Texture | null = null;
  let glRef: WebGLRenderer | null = null;
  function bindEnv(gl: WebGLRenderer) {
    glRef = gl;
    env?.dispose();
    env = buildPitEnv(gl);
    group.traverse((o) => {
      const m = (o as Mesh).material as MeshStandardMaterial | undefined;
      if (m && "envMap" in m && (m as MeshStandardMaterial).isMeshStandardMaterial) {
        m.envMap = env;
        m.needsUpdate = true;
      }
    });
  }

  // ── colours from the lineup ──────────────────────────────────────────────────────────
  let lastLineup: ShowState["lineup"] | undefined;
  const bodyCol = [new Color(), new Color()];
  const quirks: Quirk[] = DEFAULT_IDS.map((id) => lookFor(id).quirk);
  const combs: number[] = DEFAULT_IDS.map((id) => lookFor(id).comb ?? 1);
  function retint(st: ShowState) {
    for (let i = 0; i < 2; i++) {
      const e = st.lineup?.entrants[i];
      const c = e?.colors ?? DEFAULT_COLORS[i];
      const look = lookFor(e?.id ?? DEFAULT_IDS[i]);
      quirks[i] = look.quirk;
      combs[i] = look.comb ?? 1;
      birds[i].setColors(c.body, c.accent, look);
      // the feathers knocked loose on a hit match the shifted plumage
      shiftHsl(bodyCol[i].set(c.body), look);
      (rings[i].mat.uniforms.uColor.value as Color).set(CORNER_LIT[i]);
    }
  }

  // ── show state ────────────────────────────────────────────────────────────────────────
  let lastRound: ShowState["round"] = null;
  let lastHit = "";
  let koFired = 0;
  let lastDust = "";
  let lastKoDust = 0;
  /** each bird's head height standing in its guard: where a punch that misses is still aimed */
  const headY = birds.map((b, i) => {
    guard(poses[i], LEAD[i]);
    applyPose(b, poses[i], BASE_X[i], DIR[i], YAW[i]);
    b.root.updateMatrixWorld(true);
    return b.head.getWorldPosition(new Vector3()).y + 0.05;
  });
  const aimAt = new Vector3();
  const aimLocal = new Vector3();
  /**
   * Point one arm's glove at a world point, `k` of the way from where the pose has it: the shoulder
   * turns (order YXZ: yaw then pitch) and the arm stretches until the knuckles are on the point.
   * Call after the roots are final; it moves nothing but that arm, from this frame's clock alone.
   */
  const aimArm = (bird: number, a: number, at: Vector3, k: number) => {
    const A = birds[bird].arms[a];
    birds[bird].torso.worldToLocal(aimLocal.copy(at)).sub(A.shoulder.position);
    const d = aimLocal.length();
    if (d < 1e-3 || k <= 0) return;
    A.shoulder.rotation.y = lerp(A.shoulder.rotation.y, Math.atan2(aimLocal.x, aimLocal.z), k);
    A.shoulder.rotation.x = lerp(A.shoulder.rotation.x, Math.asin(clamp01(Math.abs(aimLocal.y) / d) * -Math.sign(aimLocal.y)), k);
    const len = lerp(A.mesh.scale.z * ARM_REST, Math.min(0.86, Math.max(0.3, d - 0.22)), k);
    A.mesh.scale.z = len / ARM_REST;
    A.glove.position.z = len;
    A.shoulder.updateMatrixWorld(true);
  };
  /** how far into its line the striking arm is at `hu` through the beat: there at the contact */
  const thrown = (hu: number) => smooth(seg(hu, 0.27, HIT_T)) * (1 - easeInOut(seg(hu, 0.56, 0.9)));
  const stam: [number, number] = [1, 1];
  const fat = [0, 0];
  const vols = [newVolumes(), newVolumes()];
  let hitNow: { e: Strike; vic: number; power: number; seed: number } | null = null;
  let floorNow: { who: number; t0: number; seed: number } | null = null;
  /** where a blow lands from: the striking glove's knuckles, or the spur for a kick */
  const limbAt = (atk: number, kind: BlowKind, out: Vector3) => {
    if (kind === "kick") return birds[atk].legs[LEAD[atk]].localToWorld(out.set(0, -0.42, 0.1));
    const a = kind === "hook" ? 1 - LEAD[atk] : LEAD[atk];
    return birds[atk].arms[a].glove.localToWorld(out.set(0, 0, 0.11));
  };
  /** a point over a bird's actual spot, at height y */
  const birdAt = (i: number, y: number) => v.set(birds[i].root.position.x, y, birds[i].root.position.z + 0.25);
  let lastShot = -1;
  const overlay = new FightOverlay();
  group.add(overlay.group);
  const hpShown = [1, 1];
  const flash = [0, 0];
  const rim = [0, 0];
  const v = new Vector3();
  const camTarget = new Vector3(0, 0.8, 0);
  const crowdFocus = new Vector3();
  const bodyAt = new Vector3();
  const camPos = new Vector3();
  const look = new Vector3();
  let camInit = false;
  const fwd = new Vector3();
  const right = new Vector3();
  const upv = new Vector3();
  const rel = new Vector3();
  const camPosWant = new Vector3();
  let pickBlend = 0;
  /** lab only: ?mcam=face0|face1 frames a fighter's head for close-up checks */
  const labQ = process.env.NODE_ENV !== "production" && typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const labCam = labQ?.get("mcam") ?? null;
  /** lab only: ?mcalls=1 logs draw calls per frame, summed over every pass (shadow + composer) */
  const labCalls = labQ?.get("mcalls") === "1";
  let labFrame = 0;

  function update(camera: Camera, size: { width: number; height: number }, now: number, delta: number, reduced: boolean) {
    if (labCalls && glRef) {
      glRef.info.autoReset = false;
      if (++labFrame % 30 === 0) console.info(`[moncock] calls ${glRef.info.render.calls} tris ${glRef.info.render.triangles} programs ${glRef.info.programs?.length} geos ${glRef.info.memory.geometries} tex ${glRef.info.memory.textures} size ${size.width}x${size.height} aspect ${(camera as PerspectiveCamera).aspect?.toFixed(3)} pos ${camera.position.toArray().map((x) => x.toFixed(2))}`);
      glRef.info.reset();
    }
    const st = arenaShow.get();
    if (st.lineup !== lastLineup) {
      lastLineup = st.lineup;
      retint(st);
    }
    const dt = Math.min(delta, 0.1);
    const round = st.round && st.round.script.kind === "fight" ? st.round : null;
    if (round !== lastRound) {
      lastRound = round;
      lastHit = "";
      koFired = 0;
      lastDust = "";
      lastKoDust = 0;
    }
    const script = round ? fightOf(round.script) : null;
    const plan = script ? fightPlan(script) : null;
    // lab: window.__arenaT / __moncockT pin the show clock (ms) so stills can be taken at exact beats
    const w = typeof window !== "undefined" && labQ ? (window as unknown as { __arenaT?: number; __moncockT?: number }) : null;
    const pinned = w ? (w.__arenaT ?? w.__moncockT) : undefined;
    const raw = round ? Math.max(0, typeof pinned === "number" ? pinned : arenaShow.elapsed()) : -1;
    // the real frame (HUD, outro) and the clock the birds are drawn at (earlier during the replay)
    const real = plan ? fightFrame(plan.script, raw) : null;
    const replay = !!real?.replay;
    const ms = real?.replay ? real.replay.ms : raw;
    const f = plan ? (replay ? fightFrame(plan.script, ms) : real) : null;
    const stg = plan && f ? stagingAt(plan, f, ms) : null;
    const winner = round?.winner ?? 0;

    // worn down: from HP lost and from the gas spent (a pure function of the plan and the clock)
    if (plan && stg) staminaAt(plan, ms, stam);
    else stam[0] = stam[1] = 1;
    for (let i = 0; i < 2; i++) fat[i] = stg ? clamp01(0.55 * stg.tired[i] + 0.75 * (1 - stam[i])) : 0;
    let glintLevel = 0;
    let glintBy = -1;
    let glintKind: BlowKind = "jab";
    hitNow = null;
    floorNow = null;
    let impact = 0;

    for (let i = 0; i < 2; i++) {
      guard(poses[i], LEAD[i]);
      // idle life keeps going under everything, calmer once the bird is down or celebrating
      const down = stg ? stg.down[i] : 0;
      const calm = f?.phase === "ko" ? (winner === i ? 0.4 : 0) : 1 - down;
      idle(poses[i], now, i * 1.37, LEAD[i], calm, quirks[i], fat[i]);
      flash[i] = 0;
      if (stg) {
        // worn down: the guard sags
        const tr = Math.max(stg.tired[i], fat[i]);
        poses[i].arm[0].pitch += 0.2 * tr;
        poses[i].arm[1].pitch += 0.2 * tr;
        poses[i].headPitch += 0.08 * tr;
      }
    }

    /** the hits still landing: every recent blow's reaction (a stagger outlasts its beat, even into the bell) */
    const aftermath = (from: number, weight: number) => {
      if (!plan || !stg) return;
      for (let j = from; j >= 0 && j >= from - 4; j--) {
        const h = plan.events[j];
        if (h.k !== "strike" || h.out !== "hit" || ms < h.hit || ms - h.hit > 2800) continue;
        const amp = clamp01((h.dmg - 5) / 14) + (h.down || h.ko ? 0.6 : 0);
        impact += amp * Math.exp(-(ms - h.hit) / 120);
        // the KO blow's fall is koLose's (and runs on into the outro without a seam)
        if (h.ko) {
          flash[1 - h.by] = Math.max(flash[1 - h.by], 0.2 * Math.exp(-Math.max(0, ms - h.hit - (HOLD_END - HIT_T) * h.d) / 70) * (reduced ? 0.35 : 1));
          continue;
        }
        const vic = 1 - h.by;
        const w = (1 - stg.down[vic]) * weight;
        const pw = h.dmg * (h.down || h.ko ? 1.5 : 1);
        if (w > 0) {
          const fl = react(poses[vic], h.kind, pw * w, Math.max(0, ms - h.hit - (HOLD_END - HIT_T) * h.d), vic === 0 ? -1 : 1, fat[vic]);
          flash[vic] = Math.max(flash[vic], fl * (reduced ? 0.35 : 1));
        }
      }
    };

    if (f && plan && stg) {
      if (f.phase === "intro" || f.phase === "break") {
        if (f.phase === "break") aftermath(eventIndexAt(plan, ms), 1 - stg.corner);
        for (let i = 0; i < 2; i++) corner(poses[i], stg.corner, now, i, Math.max(stg.tired[i], fat[i]));
        if (f.phase === "intro") {
          // touch gloves in the middle before the bell
          const touch = ms - 2050;
          if (touch > 0 && touch < 650) {
            const n = Math.sin((touch / 650) * Math.PI);
            for (let i = 0; i < 2; i++) {
              poses[i].x += 0.22 * n;
              poses[i].arm[LEAD[i]].len += 0.25 * n;
              poses[i].headPitch += 0.15 * n;
            }
          }
        }
      } else if (f.phase === "fight" && stg.ev) {
        const e = stg.ev;
        const u = stg.u;
        // intent: the one about to throw loads up (eyes lock, weight back, the body coils); the
        // other reads it a beat later (guard up, eyes on him)
        const it = intentAt(plan, ms);
        if (it && stg.down[it.by] === 0) {
          telegraph(poses[it.by], it.kind, it.load, it.pw, LEAD[it.by]);
          glintLevel = it.glint * (reduced ? 0.6 : 1);
          glintBy = it.by;
          glintKind = it.kind;
        }
        const seen = intentAt(plan, ms - 90);
        if (seen && stg.down[1 - seen.by] === 0) read(poses[1 - seen.by], 0.8 * seen.load);
        if (e.k === "strike") {
          const atk = e.by;
          const vic = 1 - atk;
          const side = vic === 0 ? -1 : 1;
          const power = e.out === "hit" ? e.dmg * (e.down || e.ko ? 1.5 : 1) : 8;
          const travel = clamp01(e.d / 520) * 0.65 + 0.35;
          if (e.out === "miss") {
            // overextended: the blow hangs out there, then is dragged back in time for the next beat
            attack(poses[atk], e.kind, u < HIT_T ? u : HIT_T + (1 - HIT_T) * easeIn((u - HIT_T) / (1 - HIT_T)), LEAD[atk], AIM[atk], travel);
            whiff(poses[atk], u);
            dodge(poses[vic], "jab", u, side);
          } else {
            const hu = e.out === "hit" ? hitStop(u) : u;
            attack(poses[atk], e.kind, hu, LEAD[atk], AIM[atk], travel);
            if (e.out === "block") block(poses[vic], u, power / 10);
            else if (e.out === "dodge") dodge(poses[vic], e.kind, u, side);
            else struck(poses[vic], e.kind, smooth(seg(hu, 0.3, HIT_T)) * (1 - smooth(seg(u, 0.62, 0.9))) * (1 - stg.down[vic]), u >= HIT_T ? 1 - smooth(seg(u, HOLD_END, 0.75)) : 0, side);
          }
          // one-shot effects on the contact (keyed per event; the replay fires its own), placed
          // after the rigs are written so they burst where the birds actually are
          const key = `${e.i}${replay ? "r" : ""}`;
          if (u >= HIT_T && lastHit !== key && (e.out === "hit" || e.out === "block")) {
            lastHit = key;
            hitNow = { e, vic, power, seed: e.i * 977 + plan.events.length * 13 + (round!.startedAt | 0) + (replay ? 7 : 0) };
          }
          if (e.ko && ms >= e.hit) koLose(poses[vic], Math.min(1, (ms - e.hit) / 1600), now);
          // the knockdown blow: dust where the bird lands
          if (e.down && ms >= e.hit + 0.6 * (e.end - e.hit) && lastDust !== key) {
            lastDust = key;
            floorNow = { who: vic, t0: e.hit + 0.6 * (e.end - e.hit), seed: e.i * 131 + 5 };
          }
        } else if (e.k === "clinch") {
          for (let i = 0; i < 2; i++) clinch(poses[i], stg.close, now, i, i === e.by);
        } else if (e.k === "circle") {
          const prev = e.i > 0 ? plan.events[e.i - 1] : null;
          // after an exchange, both step back out of range and reset
          const reset = prev && prev.k === "strike" && e.d > 700 ? Math.sin(Math.PI * clamp01(u / 0.4)) : 0;
          const feintAt = (uu: number) => Math.sin(clamp01((uu - 0.4) / 0.2) * Math.PI);
          for (let i = 0; i < 2; i++) {
            const feinter = e.d > 1100 && e.i % 2 === i;
            circle(poses[i], ms, i, LEAD[i], feinter ? feintAt(u) : 0, reset);
            // the other bites on it: a flinch, a beat late
            if (e.d > 1100 && !feinter) flinch(poses[i], 0.9 * feintAt(u - 90 / e.d));
          }
        } else if (e.k === "taunt") {
          crow(poses[e.by], u, now);
        } else if (e.k === "down") {
          // the one still standing backs off and crows
          const up = 1 - e.by;
          const n = stg.neutral[up];
          poses[up].x -= 0.5 * n;
          poses[up].back += 0.3 * n;
          // the crow blends in and out with the walk to the corner, instead of snapping on at the
          // knockdown and off at the rise
          crow(poses[up], 0.5 * n, now);
        }
        aftermath(e.i, 1);
        // a knockdown: down from the blow, on the sand through the count, back up
        for (let i = 0; i < 2; i++) if (stg.down[i] > 0) floored(poses[i], easeInOut(stg.down[i]), now);
      } else if (f.phase === "ko") {
        const koMs = ms - plan.koStart;
        koWin(poses[winner], Math.min(1, koMs / 1600), now);
        if (f.koPart === "celebrate") {
          // a lap of honour on the spot: more hops, wings beating
          const c = Math.min(1, (koMs - FIGHT.countMs - FIGHT.replayMs) / 500);
          poses[winner].y += Math.abs(Math.sin(koMs / 260)) * 0.1 * c * (reduced ? 0 : 1);
          poses[winner].turn += 0.3 * c;
        }
        koLose(poses[1 - winner], Math.min(1, (ms - plan.koHit) / 1600), now);
      }
      // the KO thud: dust and a flash (the real show and the replay each throw their own)
      if (ms >= plan.koHit + 420 && lastKoDust !== (replay ? 2 : 1) && ms < plan.koHit + 3000) {
        lastKoDust = replay ? 2 : 1;
        floorNow = { who: 1 - winner, t0: plan.koHit + 420, seed: 77 + (replay ? 1 : 0) };
      }
      if (ms >= plan.koHit) impact += 1.6 * Math.exp(-(ms - plan.koHit) / 160);
      if (real && real.phase === "ko" && !replay) {
        if (round!.won && koFired === 0) {
          koFired = 1;
          fx.spawnConfetti(plan.koStart + 180, birdAt(winner, 1.45));
        }
        if (round!.won && koFired === 1 && real.koPart === "celebrate") {
          koFired = 2;
          fx.spawnConfetti(plan.koStart + FIGHT.countMs + FIGHT.replayMs + 120, birdAt(winner, 1.45));
        }
      }
    }

    // write the rigs
    for (let i = 0; i < 2; i++) {
      applyPose(birds[i], poses[i], BASE_X[i], DIR[i], YAW[i]);
      for (const A of birds[i].arms) A.glove.scale.set(A.side * GLOVE, GLOVE, GLOVE);
    }
    // keep them squared up to each other as they circle round the middle
    const square = f && stg && f.phase === "fight" ? (1 - stg.corner) * (1 - Math.max(stg.down[0], stg.down[1])) : 0;
    if (square > 0) {
      const dx = birds[1].root.position.x - birds[0].root.position.x;
      const dz = birds[1].root.position.z - birds[0].root.position.z;
      birds[0].root.rotation.y += (Math.atan2(dx, dz) - Math.PI / 2) * square;
      birds[1].root.rotation.y += (Math.atan2(-dx, -dz) + Math.PI / 2) * square;
    }
    for (let i = 0; i < 2; i++) birds[i].root.updateMatrixWorld(true);
    // solid bodies: push the roots apart by exactly the deepest overlap (gloves, beaks, wings and
    // spurs reach; bellies, chests, heads, combs and tails never pass through each other)
    const labOff = labQ && typeof window !== "undefined" ? (window as unknown as { __moncockOff?: { sep?: boolean; fit?: boolean } }).__moncockOff : undefined;
    for (let i = 0; i < 2; i++) measure(birds[i], vols[i], combs[i]);
    // a blow that lands (or meets the guard) really arrives: the attacker's lunge is topped up so
    // the glove (or the spur) meets the head (or the belly) at the contact. Measured from this
    // frame's pose, so it is still a pure function of the clock
    if (stg?.ev?.k === "strike" && (stg.ev.out === "hit" || stg.ev.out === "block") && f?.phase === "fight") {
      const e = stg.ev;
      const atk = e.by;
      const vic = 1 - atk;
      const hu = e.out === "hit" ? hitStop(stg.u) : stg.u;
      // stepping in through the wind-up (not a dash at the last instant), back out after
      const env = smooth(seg(hu, 0.04, HIT_T)) * (1 - easeInOut(seg(hu, 0.56, 1)));
      if (env > 0) {
        limbAt(atk, e.kind, tmpV);
        const ti = e.kind === "kick" ? 0 : e.kind === "slam" ? 1 : 2;
        const R = vols[vic].r[ti] + (e.kind === "kick" ? 0.06 : 0.14) + (e.out === "block" ? 0.1 : -0.02);
        rel.subVectors(vols[vic].at[ti], tmpV);
        const along = rel.x * DIR[atk];
        const lat = rel.y * rel.y + rel.z * rel.z;
        const reach = Math.max(0, Math.min(Math.min(0.45, 0.0006 * e.d), along - Math.sqrt(Math.max(0, R * R - lat))));
        // (capped by the beat's length, so a quick combination punch never lunges across the pit)
        if (reach > 0) {
          birds[atk].root.position.x += DIR[atk] * reach * env;
          birds[atk].root.updateMatrixWorld(true);
          measure(birds[atk], vols[atk], combs[atk]);
        }
      }
    }
    if (!labOff?.sep) {
      const need = pushNeeded(vols[0], vols[1], 0.012);
      if (need > 0) {
        // who gives way: a bird on the sand stays where it fell; a lunge is absorbed by the one
        // lunging (it presses in, it doesn't shove the other across the pit); a clinch shares it
        let w1 = stg?.ev?.k === "strike" ? (stg.ev.by === 1 ? 0.72 : 0.28) : 0.5;
        if (stg) w1 = lerp(w1, stg.down[0] > stg.down[1] ? 1 : 0, clamp01(Math.abs(stg.down[0] - stg.down[1]) * 4));
        if (f?.phase === "ko") w1 = winner === 1 ? 1 : 0;
        birds[0].root.position.x -= need * (1 - w1);
        birds[1].root.position.x += need * w1;
        for (let i = 0; i < 2; i++) {
          // and never through the rail
          const r = birds[i].root.position;
          const d = Math.hypot(r.x, r.z);
          if (d > PIT_INNER) {
            r.x *= PIT_INNER / d;
            r.z *= PIT_INNER / d;
          }
          birds[i].root.updateMatrixWorld(true);
          measure(birds[i], vols[i], combs[i]);
        }
      }
    }

    // the punch itself: the striking glove is steered onto what the script says it meets (the face,
    // the guard, or the air where the head was), arriving at the contact, a size bigger on the way
    if (stg?.ev?.k === "strike" && stg.ev.kind !== "kick" && f?.phase === "fight") {
      const e = stg.ev;
      const atk = e.by;
      const vic = 1 - atk;
      const hu = e.out === "hit" ? hitStop(stg.u) : e.out === "miss" && stg.u > HIT_T ? HIT_T + (1 - HIT_T) * easeIn((stg.u - HIT_T) / (1 - HIT_T)) : stg.u;
      const k = thrown(hu);
      if (k > 0) {
        const arms = e.kind === "jab" ? [LEAD[atk]] : e.kind === "hook" ? [1 - LEAD[atk]] : [0, 1];
        for (const a of arms) {
          if (e.out === "block") {
            birds[vic].arms[LEAD[vic]].glove.getWorldPosition(aimAt);
            birds[vic].arms[1 - LEAD[vic]].glove.getWorldPosition(tmpV);
            aimAt.lerp(tmpV, 0.5);
            aimAt.x += DIR[vic] * 0.12;
          } else if (e.out === "hit") {
            aimAt.copy(vols[vic].at[2]);
            aimAt.x += DIR[vic] * vols[vic].r[2] * 0.7;
            aimAt.z += 0.12;
          } else aimAt.set(birds[vic].root.position.x + DIR[vic] * 0.2, headY[vic], birds[vic].root.position.z + 0.14);
          if (e.kind === "slam") {
            aimAt.y += 0.12;
            aimAt.z += a === LEAD[atk] ? 0.12 : -0.14;
          }
          aimArm(atk, a, aimAt, k);
          const G = GLOVE * (1 + (reduced ? 0 : 0.32 * k));
          birds[atk].arms[a].glove.scale.set(birds[atk].arms[a].side * G, G, G);
        }
      }
    }

    // the contact's bursts, at the victim's real head (or belly, for a kick), on the attacker's side
    if (hitNow && plan) {
      const { e, vic, power } = hitNow;
      const vi = e.kind === "kick" ? 0 : 2;
      const toward = Math.sign(birds[1 - vic].root.position.x - birds[vic].root.position.x) || -DIR[vic];
      v.copy(vols[vic].at[vi]);
      v.x += toward * vols[vic].r[vi] * 0.9;
      v.z += 0.08;
      // a punch bursts where its glove is
      if (e.kind === "jab" || e.kind === "hook") limbAt(1 - vic, e.kind, v).z += 0.1;
      if (e.out === "hit") {
        const p01 = Math.min(1, power / 18);
        fx.spawnStar(e.hit, v, p01, e.kind === "slam" || e.down || e.ko ? GOLD : PINK);
        const n = (e.kind === "jab" ? 3 : e.kind === "hook" ? 5 : e.kind === "kick" ? 6 : 9) + (e.down || e.ko ? 6 : 0);
        fx.spawnSpray(hitNow.seed + 3, e.hit, v, -toward, p01 * (reduced ? 0.5 : 1));
        fx.spawnFeathers(hitNow.seed, e.hit, v.clone().setY(v.y - 0.12), -toward, n, bodyCol[vic].clone().multiplyScalar(1.25));
      } else fx.spawnStar(e.hit, v, 0.25, BLOCK_BLUE);
    }
    if (labQ && hitNow && hitNow.e.out === "hit") {
      // lab: how far the striking glove (or spur) is from the victim's body at the contact
      const { e, vic } = hitNow;
      const atk = 1 - vic;
      const limbs = e.kind === "kick" ? [-1] : e.kind === "jab" ? [LEAD[atk]] : e.kind === "hook" ? [1 - LEAD[atk]] : [0, 1];
      let best = Infinity;
      for (const a of limbs) {
        const r = a < 0 ? 0.07 : 0.15;
        if (a < 0) limbAt(atk, "kick", tmpV);
        else birds[atk].arms[a].glove.localToWorld(tmpV.set(0, 0, 0.11));
        for (let k = 0; k < vols[vic].at.length; k++) best = Math.min(best, tmpV.distanceTo(vols[vic].at[k]) - vols[vic].r[k] - r);
      }
      dbg.reach.push([e.i, e.kind, +best.toFixed(3)]);
    }
    if (floorNow) {
      birds[floorNow.who].torso.getWorldPosition(v);
      v.y = 0.02;
      fx.spawnDust(floorNow.seed, floorNow.t0, v, reduced ? 0.4 : 1);
    }
    // the anticipation glint on the loaded glove (or spur)
    if (glintLevel > 0.01 && glintBy >= 0) {
      const b = birds[glintBy];
      if (glintKind === "kick") b.legs[LEAD[glintBy]].localToWorld(v.set(0, -0.4, 0.12));
      else b.arms[glintKind === "hook" ? 1 - LEAD[glintBy] : LEAD[glintBy]].glove.localToWorld(v.set(0, 0.06, 0.2));
      fx.setGlint(glintLevel, v, camera, ms);
    } else fx.setGlint(0, v, camera, ms);

    for (let i = 0; i < 2; i++) {
      // rim: gold on the backed fighter, eased
      const want = st.pick === i ? (round ? 0.55 : 0.9) : 0;
      rim[i] += (want - rim[i]) * (1 - Math.exp(-dt * 6));
      birds[i].fx.uRim.value.copy(GOLD).multiplyScalar(rim[i] * 0.7);
      birds[i].fx.uFlash.value = flash[i];
      // hp (the real clock's, not the replay's)
      const hp = real ? real.hp[i] / 100 : 1;
      hpShown[i] += (hp - hpShown[i]) * (1 - Math.exp(-dt * 10));
      const u = rings[i].mat.uniforms;
      u.uFill.value = hpShown[i];
      u.uPick.value = rim[i];
      u.uFlash.value = flash[i] * 1.6;
      u.uTime.value = now;
      // the rings follow the birds round the pit (corners, clinches), and stay where a fallen one stood
      rings[i].mesh.position.x = birds[i].root.position.x - DIR[i] * LIE_X * poses[i].lie;
      rings[i].mesh.position.z = birds[i].root.position.z + LIE_BACK * poses[i].lie;
    }

    // the lights: hard key and rims, kicked up for a beat on the big impacts
    const kick = Math.min(1.6, impact) * (reduced ? 0.35 : 1);
    keyLight.intensity = KEY_I * (1 + 0.55 * kick);
    fill.intensity = FILL_I * (1 + 0.8 * kick);
    rimPink.intensity = RIM_PINK_I * (1 + 0.6 * kick);
    if (rimViolet) rimViolet.intensity = RIM_VIOLET_I * (1 + 0.6 * kick);

    // the pick spot and the win light
    pickBlend += ((st.pick >= 0 ? 1 : 0) - pickBlend) * (1 - Math.exp(-dt * 5));
    if (st.pick >= 0) {
      pickSpot.target.position.set(birds[st.pick].root.position.x, 0.7, birds[st.pick].root.position.z);
    }
    pickSpot.intensity = pickBlend * (high ? 30 : 26) * (real?.phase === "ko" && round && round.winner !== st.pick ? 0.35 : 1);
    if (winLight) {
      const on = real?.phase === "ko" && round?.won && !replay ? Math.min(1, real.koMs / 400) : 0;
      winLight.position.x = round ? birds[round.winner].root.position.x : 0;
      winLight.position.z = round ? birds[round.winner].root.position.z + 0.8 : 0.8;
      winLight.intensity = on * (8 + 3 * Math.sin(now * 6));
    }

    fx.update(ms, camera, reduced);
    // the crowd: a pure function of the plan and the real show clock (it watches the replay live)
    pit.crowd.fight(round ? plan : null, round ? raw : -1, now, crowdFocus.set(0.5 * (birds[0].root.position.x + birds[1].root.position.x), 0.8, 0), reduced);

    // ── camera: the director's shot, framed for the aspect; a new shot cuts, a held one eases ──
    const cam = camera as PerspectiveCamera;
    const aspect = size.width / Math.max(1, size.height);
    const tanH = Math.tan((cam.fov * Math.PI) / 360);
    const fit = (hh: number, hw: number) => Math.max(hh / tanH, hw / (tanH * aspect));
    // fit both fighters and the full height (≈ 1.32 m above/below the target). A wide stage shows
    // the set around them (±2.3 m); a near-square phone stage frames the fighters tighter (±1.85 m)
    const halfW = 1.85 + 0.45 * Math.min(1, Math.max(0, aspect - 1.1) / 0.9);
    let dist = Math.max(1.32 / tanH, halfW / (tanH * aspect));
    let elev = 0.29;
    let tx = 0;
    let ty = 0.72;
    let tz = 0;
    let yaw = Math.sin(now * 0.13) * 0.05;
    let key = -1;
    dbg.shot = "none";
    dbg.focus = -1;
    if (real && plan && round) {
      const shot = shotAt(plan, real, raw, winner);
      key = shot.key;
      dbg.shot = shot.kind;
      dbg.focus = shot.focus;
      const bx = (i: number) => birds[i].root.position.x;
      const mid = 0.5 * (bx(0) + bx(1));
      const fx0 = shot.focus >= 0 ? bx(shot.focus) : mid;
      const drift = reduced ? 0 : shot.since / 1000;
      switch (shot.kind) {
        case "open": {
          const a = Math.min(1, shot.since / FIGHT.introMs);
          const e = a * a * (3 - 2 * a);
          dist *= 1.2 - 0.2 * e;
          elev = 0.36 - 0.07 * e;
          yaw = 0.3 * (1 - e);
          break;
        }
        case "wide":
          yaw = shot.side * 0.14 + (reduced ? 0 : 0.01 * drift);
          dist *= 0.97 - 0.01 * Math.min(4, drift);
          tx = mid * 0.4;
          if (real.round === real.rounds && real.roundLeftMs < 5000) dist *= 0.93;
          break;
        case "punch":
          // close, nearly side-on and a little above the rail: both birds, the glove and the feet
          dist = fit(0.85, 1.35) * (1 - 0.04 * Math.min(1.5, drift));
          tx = fx0 * 0.4 + mid * 0.6;
          ty = 0.95;
          elev = 0.17;
          yaw = shot.focus === 1 ? -0.1 : 0.1;
          break;
        case "two":
          dist = fit(0.75, 1.05);
          tx = mid;
          ty = 0.85;
          elev = 0.14;
          yaw = shot.side * 0.32;
          break;
        case "down":
          // over the bird where it actually lies, side-on, from the pit's middle
          birds[shot.focus].torso.getWorldPosition(bodyAt);
          dist = fit(0.75, 1.05);
          tx = bodyAt.x * 0.85;
          tz = bodyAt.z;
          ty = 0.3;
          elev = 0.38;
          yaw = (bodyAt.x < 0 ? 0.3 : -0.3) + (reduced ? 0 : 0.04 * drift);
          break;
        case "corner":
          // from the middle of the pit, looking into the bird's corner
          dist = fit(0.72, 0.82);
          tx = fx0 * 0.9;
          ty = 0.75;
          elev = 0.16;
          yaw = (shot.focus === 0 ? 0.45 : -0.45) + (reduced ? 0 : (shot.focus === 0 ? -1 : 1) * 0.03 * drift);
          break;
        case "ko": {
          const a = Math.min(1, shot.since / 1800);
          birds[shot.focus].torso.getWorldPosition(bodyAt);
          dist = fit(0.75, 1.15) * (1.08 - 0.08 * a);
          tx = bodyAt.x * 0.8;
          tz = bodyAt.z;
          ty = 0.32;
          elev = 0.38;
          yaw = bodyAt.x < 0 ? 0.35 : -0.35;
          break;
        }
        case "replay": {
          const a = Math.min(1, shot.since / FIGHT.replayMs);
          dist = fit(0.58, 0.9);
          tx = mid;
          ty = 1.0;
          elev = 0.05;
          // from behind the one who threw it (the other one is the shot's focus)
          yaw = (shot.focus === 1 ? -0.7 : 0.7) + (shot.focus === 1 ? 1 : -1) * 0.3 * a;
          break;
        }
        case "hero": {
          const a = Math.min(1, shot.since / 2600);
          // the winner low in frame (the card sits above), over the rail, from the pit's middle side
          dist = fit(1.05, 1.05) * (1.06 - 0.08 * a);
          tx = fx0 * 0.85;
          ty = 1.1;
          elev = 0.13;
          yaw = fx0 < 0 ? 0.28 : -0.28;
          break;
        }
      }
    }
    if (reduced) yaw *= 0.5;
    else if (stg?.ev?.k === "strike" && stg.ev.out !== "miss" && f?.phase === "fight" && (dbg.shot === "wide" || dbg.shot === "open")) {
      // the broadcast angle leans in on each punch that arrives; the fit below keeps both birds in
      dist *= 1 - 0.09 * smooth(seg(stg.u, 0.15, HIT_T)) * (1 - smooth(seg(stg.u, 0.62, 1)));
    }
    if (!labOff?.fit) {
      // frame from where the birds ACTUALLY are (their measured bodies, after the poses and the
      // push-apart), never from their stance spots: on the count and the KO the shot leans over
      // toward the one standing, and every shot then dollies back just enough that whoever must be
      // seen (both, or the one a single is on: the close-up, the corner, the hero) has head, comb,
      // body and feet inside a safe margin
      if ((dbg.shot === "down" || dbg.shot === "ko") && dbg.focus >= 0) tx = lerp(tx, 0.5 * (vols[0].at[0].x + vols[1].at[0].x), 0.5);
      const req = dbg.focus >= 0 && (dbg.shot === "corner" || dbg.shot === "hero") ? [dbg.focus] : [0, 1];
      const ce = Math.cos(elev);
      fwd.set(-Math.sin(yaw) * ce, -Math.sin(elev), -Math.cos(yaw) * ce);
      right.crossVectors(fwd, UP).normalize();
      upv.crossVectors(right, fwd);
      camPosWant.set(tx, ty, tz).addScaledVector(fwd, -dist);
      const mx = FRAME_MARGIN * tanH * aspect;
      const my = FRAME_MARGIN * tanH;
      let back = 0;
      for (const i of req) {
        const V = vols[i];
        for (let k = 0; k < 5; k++) {
          const P = k < 4 ? V.at[k] : birds[i].root.position;
          const r = k < 4 ? V.r[k] : 0.1;
          rel.subVectors(P, camPosWant);
          const zc = rel.dot(fwd);
          const need = Math.max((Math.abs(rel.dot(right)) + r) / mx, (Math.abs(rel.dot(upv)) + r) / my);
          back = Math.max(back, need - zc);
        }
      }
      dist += back;
    }
    camTarget.set(tx, ty, tz);
    v.set(Math.sin(yaw) * Math.cos(elev), Math.sin(elev), Math.cos(yaw) * Math.cos(elev)).multiplyScalar(dist).add(camTarget);
    // reduced motion still cuts (a cut is not motion; see chog/world.ts)
    const cut = key !== lastShot && key >= 0;
    lastShot = key;
    if (!camInit || cut) {
      camPos.copy(v);
      look.copy(camTarget);
      camInit = true;
    }
    const kk = 1 - Math.exp(-dt * 3);
    camPos.lerp(v, kk);
    look.lerp(camTarget, kk);
    const trauma = plan && round ? traumaAt(plan, ms) * (replay ? 0.6 : 1) + (real?.phase === "ko" && !replay ? 0.45 * Math.exp(-Math.max(0, raw - plan.koHit - 700) / 220) * (raw > plan.koHit + 700 ? 1 : 0) : 0) : 0;
    const sh = Math.min(1, trauma) ** 2 * (reduced ? 0.2 : 1);
    cam.position.copy(camPos);
    cam.position.x += 0.07 * sh * Math.sin(now * 47);
    cam.position.y += 0.05 * sh * Math.sin(now * 61 + 1.3);
    cam.lookAt(look);
    if (labCam === "face0" || labCam === "face1") {
      const b = birds[labCam === "face0" ? 0 : 1];
      b.head.getWorldPosition(look);
      cam.position.set(look.x + (labCam === "face0" ? 0.55 : -0.55), look.y + 0.12, look.z + 1.25);
      cam.lookAt(look);
    }
    cam.rotateZ(0.012 * sh * Math.sin(now * 37 + 0.7));

    // the broadcast graphics (the knockdown and KO plates keep clear of the birds: their body volumes and feet)
    const L = st.lineup;
    const boxes =
      round && real && (real.phase === "ko" || real.down)
        ? (birds.map((b, i) =>
            screenBox(cam, [...vols[i].at.map((p, k) => ({ p, r: vols[i].r[k] })), { p: b.root.getWorldPosition(boxFeet[i]), r: 0.14 * b.root.scale.x }]),
          ) as [ScreenBox | null, ScreenBox | null])
        : undefined;
    overlay.update(
      cam,
      round ? real : null,
      raw,
      { names: [L?.entrants[0]?.name ?? "Moncock", L?.entrants[1]?.name ?? "Moncock"], colors: [L?.entrants[0]?.colors.accent ?? "#ef4444", L?.entrants[1]?.colors.accent ?? "#f97316"], winner },
      reduced,
      boxes,
    );
  }

  const boxFeet = [new Vector3(), new Vector3()];

  /** dev probe: where the birds are against the camera, and how close their bodies are */
  const dbg = { shot: "none" as string, focus: -1, reach: [] as [number, string, number][] };
  const tmpV = new Vector3();
  const frustumM = new Matrix4();
  const frustum = new Frustum();
  function metrics(camera: Camera) {
    group.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    frustum.setFromProjectionMatrix(frustumM.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const inFrame: boolean[] = [];
    const ndc: number[][] = [];
    for (let i = 0; i < 2; i++) {
      measure(birds[i], vols[i], combs[i]);
      // belly and head both inside the frustum
      const ok = frustum.containsPoint(vols[i].at[0]) && frustum.containsPoint(vols[i].at[2]);
      inFrame.push(ok);
      const pB = vols[i].at[0].clone().project(camera);
      const pH = vols[i].at[2].clone().project(camera);
      ndc.push([+pB.x.toFixed(2), +pB.y.toFixed(2), +pH.x.toFixed(2), +pH.y.toFixed(2)]);
    }
    let hidden = false;
    for (const b of birds) {
      if (!b.root.visible || b.root.scale.x < 0.3 || b.root.position.y < -0.01 || b.torso.scale.y < 0.3) hidden = true;
      // nothing of the body below the sand (its lowest volume's bottom)
      b.torso.getWorldPosition(tmpV);
      if (tmpV.y < -0.05) hidden = true;
    }
    return { reach: dbg.reach, shot: dbg.shot, focus: dbg.focus, gap: minGap(vols[0], vols[1]), inFrame, ndc, hidden, x: [birds[0].root.position.x, birds[1].root.position.x] };
  }

  function dispose() {
    overlay.dispose();
    bag.dispose();
    env?.dispose();
    env = null;
    key.shadow.map?.dispose();
  }

  // v0.6 power boost (ui/three/boost/BoostFx): fighter i's torso centre in world space, for the aura
  // (the root sits at the feet; the pit's sand is y = 0)
  const fighterWorld = (i: 0 | 1, out: Vector3) => birds[i].torso.getWorldPosition(out);
  return { group, update, bindEnv, dispose, metrics, fighterWorld };
}
