/**
 * Moncock Fight's world: the pit, two Moncocks, the lights, the particles and the camera, built
 * once per tier and driven by one update() per frame from the scene's useFrame.
 *
 * The show is read straight from `arenaShow` (no React state per frame): fightFrame() of the
 * round's script at arenaShow.elapsed() places everybody, so the 3D show ends exactly when the
 * shell expects. One-shot effects fire on state edges (a blow's hit passing), and particles are
 * functions of the show clock from their spawn time.
 */
import {
  Color,
  Group,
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
import type { FightScript } from "../../../engine";
import { arenaShow, type ShowState } from "../../showStore";
import { FIGHT, fightFrame } from "../../timeline";
import { buildPitEnv } from "./env";
import { buildFx } from "./fx";
import { buildPit, hpRingMaterial } from "./pit";
import { HIT_T, HOLD_END, applyPose, attack, guard, hitStop, idle, koLose, koWin, newPose, react, type Pose } from "./pose";
import { buildRooster, type Rooster } from "./rooster";
import { bodyDetail, carpetTexture, eyeTexture, featherNormal, sandTextures, stripeTexture, tuftNormal } from "./textures";
import { Bag } from "./util";

const ROSTER = ARENA_GAMES["moncock-fight"].roster;
const DEFAULT_COLORS = [ROSTER[0].colors, ROSTER[6].colors];
/** where each fighter stands (world x) and which way "toward the opponent" is */
const BASE_X = [-0.82, 0.82];
const DIR = [1, -1];
/** facing the opponent, turned ~25° toward the camera */
const YAW = [Math.PI / 2 - 0.44, -(Math.PI / 2 - 0.44)];
/** the arm on the camera side leads (jabs): local −x for the left fighter, +x for the right */
const LEAD = [1, 0];
const SHAKE: Record<string, number> = { jab: 0.28, hook: 0.42, kick: 0.5, slam: 0.75 };
const GOLD = new Color("#ffb53d");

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
  const tx = { feather, body: bag.add(bodyDetail()), eye: bag.add(eyeTexture()), stripes: bag.add(stripeTexture()) };
  tx.stripes.repeat.set(1, 3);
  const pit = buildPit({ sandMap: sand.map, sandBump: sand.bump, tuft: bag.add(tuftNormal(256)), carpet: bag.add(carpetTexture()) }, bag, opts);
  group.add(pit.group);

  // fighters
  const birds: Rooster[] = [0, 1].map(() => buildRooster(tx, bag, high)) as Rooster[];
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
  const key = new SpotLight("#ffd8b0", high ? 62 : 56, 9, 0.62, 0.55, 2);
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
  const rimPink = new PointLight("#ff4fb8", high ? 6 : 8, 10, 2);
  rimPink.position.set(-2.6, 2.2, -2.4);
  group.add(rimPink);
  let rimViolet: PointLight | null = null;
  if (!opts.constrained) {
    rimViolet = new PointLight("#7d6bff", 10, 10, 2);
    rimViolet.position.set(2.7, 2.3, -2.2);
    group.add(rimViolet);
  }
  // a low warm fill from the camera side so faces read
  const fill = new PointLight("#ffc89a", 3.2, 12, 2);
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
  function retint(st: ShowState) {
    for (let i = 0; i < 2; i++) {
      const c = st.lineup?.entrants[i]?.colors ?? DEFAULT_COLORS[i];
      birds[i].setColors(c.body, c.accent);
      bodyCol[i].set(c.body);
      (rings[i].mat.uniforms.uColor.value as Color).set(c.accent).lerp(new Color("#ff7ac8"), 0.25);
    }
  }

  // ── show state ────────────────────────────────────────────────────────────────────────
  let lastRound: ShowState["round"] = null;
  let lastHit = -1;
  let koFired = false;
  let trauma = 0;
  const hpShown = [1, 1];
  const flash = [0, 0];
  const rim = [0, 0];
  const v = new Vector3();
  const camTarget = new Vector3(0, 0.8, 0);
  const camPos = new Vector3();
  const look = new Vector3();
  let camInit = false;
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
      lastHit = -1;
      koFired = false;
      if (round && labQ?.has("mpin")) console.info(`[moncock] round winner ${round.winner} won ${round.won} blows ${(round.script as FightScript).blows.map((b) => b.by + b.kind[0] + b.power).join(" ")}`);
    }
    const script = round?.script as FightScript | undefined;
    // lab only: window.__moncockT pins the show clock (ms) so stills can be taken at exact beats
    const pinned = labQ?.has("mpin") ? (window as unknown as { __moncockT?: number }).__moncockT : undefined;
    const ms = round ? Math.max(0, typeof pinned === "number" ? pinned : arenaShow.elapsed()) : -1;
    const f = script ? fightFrame(script, ms) : null;

    for (let i = 0; i < 2; i++) {
      guard(poses[i], LEAD[i]);
      // idle life keeps going under everything, calmer once the bird is down or celebrating
      const calm = f?.phase === "ko" ? (round!.winner === i ? 0.4 : 0) : 1;
      idle(poses[i], now, i * 1.37, LEAD[i], calm);
      flash[i] = 0;
    }

    if (f && script && f.phase === "fight" && f.blow >= 0) {
      const b = script.blows[f.blow];
      const atk = b.by;
      const vic = 1 - atk;
      attack(poses[atk], b.kind, hitStop(f.blowT), LEAD[atk]);
      if (f.blowT >= HIT_T) {
        const after = Math.max(0, f.blowT - HOLD_END) * FIGHT.blowMs;
        // which side of the victim the blow comes from, in the victim's local frame
        flash[vic] = react(poses[vic], b.kind, b.power, after, vic === 0 ? -1 : 1) * (reduced ? 0.35 : 1);
        if (lastHit !== f.blow) {
          lastHit = f.blow;
          const tHit = FIGHT.introMs + f.blow * FIGHT.blowMs + HIT_T * FIGHT.blowMs;
          trauma = Math.min(1, trauma + SHAKE[b.kind] * (0.6 + b.power / 50));
          // contact point: between them, at the victim's chest/face
          const hy = b.kind === "kick" ? 0.8 : b.kind === "slam" ? 1.15 : 1.3;
          v.set(BASE_X[vic] + DIR[vic] * 0.32, hy, 0.25);
          fx.spawnStar(tHit, v, Math.min(1, b.power / 22), b.kind === "slam" ? GOLD : new Color("#ffc4ea"));
          const n = b.kind === "jab" ? 3 : b.kind === "hook" ? 5 : b.kind === "kick" ? 6 : 9;
          fx.spawnFeathers(f.blow * 977 + script.blows.length * 13 + (round!.startedAt | 0), tHit, v.setY(hy - 0.15), -DIR[vic], n, bodyCol[vic].clone().multiplyScalar(1.25));
        }
      }
    }
    if (f && script && f.phase === "ko") {
      const w = round!.winner;
      koWin(poses[w], f.koT, now);
      koLose(poses[1 - w], f.koT, now, Math.PI / 2 - 0.44);
      if (!koFired) {
        koFired = true;
        if (round!.won) {
          const tKo = FIGHT.introMs + script.blows.length * FIGHT.blowMs;
          fx.spawnConfetti(tKo + 180, v.set(BASE_X[w], 1.45, 0.25));
        }
      }
    }

    // write the rigs
    for (let i = 0; i < 2; i++) {
      applyPose(birds[i], poses[i], BASE_X[i], DIR[i], YAW[i]);
      // rim: gold on the backed fighter, eased
      const want = st.pick === i ? (round ? 0.55 : 0.9) : 0;
      rim[i] += (want - rim[i]) * (1 - Math.exp(-dt * 6));
      birds[i].fx.uRim.value.copy(GOLD).multiplyScalar(rim[i] * 0.7);
      birds[i].fx.uFlash.value = flash[i];
      // hp
      const hp = f ? f.hp[i] / 100 : 1;
      hpShown[i] += (hp - hpShown[i]) * (1 - Math.exp(-dt * 10));
      const u = rings[i].mat.uniforms;
      u.uFill.value = hpShown[i];
      u.uPick.value = rim[i];
      u.uFlash.value = flash[i] * 1.6;
      u.uTime.value = now;
    }

    // the pick spot and the win light
    pickBlend += ((st.pick >= 0 ? 1 : 0) - pickBlend) * (1 - Math.exp(-dt * 5));
    if (st.pick >= 0) {
      pickSpot.target.position.set(birds[st.pick].root.position.x, 0.7, 0);
    }
    pickSpot.intensity = pickBlend * (high ? 30 : 26) * (f?.phase === "ko" && round && round.winner !== st.pick ? 0.35 : 1);
    if (winLight) {
      const on = f?.phase === "ko" && round?.won ? Math.min(1, f.koT * 4) : 0;
      winLight.position.x = round ? BASE_X[round.winner] : 0;
      winLight.intensity = on * (8 + 3 * Math.sin(now * 6));
    }

    fx.update(ms, camera, reduced);

    // ── camera: framing for the aspect, a gentle drift, a push in on the KO, shake ─────────
    const cam = camera as PerspectiveCamera;
    const aspect = size.width / Math.max(1, size.height);
    const tanH = Math.tan((cam.fov * Math.PI) / 360);
    // fit both fighters and the full height (≈ 1.32 m above/below the target). A wide stage shows
    // the set around them (±2.3 m); a near-square phone stage frames the fighters tighter (±1.85 m)
    const halfW = 1.85 + 0.45 * Math.min(1, Math.max(0, aspect - 1.1) / 0.9);
    let dist = Math.max(1.32 / tanH, halfW / (tanH * aspect));
    let elev = 0.29;
    let tx = 0;
    let yaw = Math.sin(now * 0.13) * 0.05;
    if (f?.phase === "ko") {
      const k = Math.min(1, f.koT * 1.6);
      const e = k * k * (3 - 2 * k);
      tx = BASE_X[round!.winner] * 0.12 * e;
      dist *= 1 - 0.05 * e;
      elev -= 0.04 * e;
    }
    if (reduced) yaw = 0;
    camTarget.set(tx, 0.72, 0);
    v.set(Math.sin(yaw) * Math.cos(elev), Math.sin(elev), Math.cos(yaw) * Math.cos(elev)).multiplyScalar(dist).add(camTarget);
    if (!camInit) {
      camPos.copy(v);
      look.copy(camTarget);
      camInit = true;
    }
    const kk = 1 - Math.exp(-dt * 3);
    camPos.lerp(v, kk);
    look.lerp(camTarget, kk);
    trauma = Math.max(0, trauma - dt * 1.7);
    const sh = trauma * trauma * (reduced ? 0.2 : 1);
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
  }

  function dispose() {
    bag.dispose();
    env?.dispose();
    env = null;
    key.shadow.map?.dispose();
  }

  return { group, update, bindEnv, dispose };
}
