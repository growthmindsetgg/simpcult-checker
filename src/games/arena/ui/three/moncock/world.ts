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
import { arenaShow, type ShowState } from "../../showStore";
import { FIGHT, fightFrame, fightOf, fightPlan } from "../../timeline";
import { shotAt, stagingAt, traumaAt } from "../fight/director";
import { FightOverlay } from "../fight/overlay";
import { lookFor, type Quirk } from "../looks";
import { shiftHsl } from "./materials";
import { buildPitEnv } from "./env";
import { buildFx } from "./fx";
import { buildPit, hpRingMaterial } from "./pit";
import { HIT_T, HOLD_END, applyPose, attack, block, circle, clinch, corner, crow, dodge, floored, guard, hitStop, idle, koLose, koWin, newPose, react, whiff, type Pose } from "./pose";
import { buildRooster, type Rooster } from "./rooster";
import { bodyDetail, carpetTexture, eyeTexture, featherNormal, sandTextures, stripeTexture, tuftNormal } from "./textures";
import { Bag, easeInOut } from "./util";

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
const GOLD = new Color("#ffb53d");
const PINK = new Color("#ffc4ea");
const BLOCK_BLUE = new Color("#bcd2ff");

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
  const quirks: Quirk[] = DEFAULT_IDS.map((id) => lookFor(id).quirk);
  function retint(st: ShowState) {
    for (let i = 0; i < 2; i++) {
      const e = st.lineup?.entrants[i];
      const c = e?.colors ?? DEFAULT_COLORS[i];
      const look = lookFor(e?.id ?? DEFAULT_IDS[i]);
      quirks[i] = look.quirk;
      birds[i].setColors(c.body, c.accent, look);
      // the feathers knocked loose on a hit match the shifted plumage
      shiftHsl(bodyCol[i].set(c.body), look);
      (rings[i].mat.uniforms.uColor.value as Color).set(c.accent).lerp(new Color("#ff7ac8"), 0.25);
    }
  }

  // ── show state ────────────────────────────────────────────────────────────────────────
  let lastRound: ShowState["round"] = null;
  let lastHit = "";
  let koFired = 0;
  let lastShot = -1;
  const overlay = new FightOverlay();
  group.add(overlay.group);
  const hpShown = [1, 1];
  const flash = [0, 0];
  const rim = [0, 0];
  const v = new Vector3();
  const camTarget = new Vector3(0, 0.8, 0);
  const bodyAt = new Vector3();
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
      lastHit = "";
      koFired = 0;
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

    for (let i = 0; i < 2; i++) {
      guard(poses[i], LEAD[i]);
      // idle life keeps going under everything, calmer once the bird is down or celebrating
      const down = stg ? stg.down[i] : 0;
      const calm = f?.phase === "ko" ? (winner === i ? 0.4 : 0) : 1 - down;
      idle(poses[i], now, i * 1.37, LEAD[i], calm, quirks[i]);
      flash[i] = 0;
      if (stg) {
        // worn down: the guard sags
        const tr = stg.tired[i];
        poses[i].arm[0].pitch += 0.18 * tr;
        poses[i].arm[1].pitch += 0.18 * tr;
        poses[i].headPitch += 0.08 * tr;
      }
    }

    if (f && plan && stg) {
      if (f.phase === "intro" || f.phase === "break") {
        for (let i = 0; i < 2; i++) corner(poses[i], stg.corner, now, i, stg.tired[i]);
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
        if (e.k === "strike") {
          const atk = e.by;
          const vic = 1 - atk;
          const side = vic === 0 ? -1 : 1;
          const power = e.out === "hit" ? e.dmg * (e.down || e.ko ? 1.5 : 1) : 8;
          if (e.out === "miss") {
            attack(poses[atk], e.kind, Math.min(hitStop(u), HIT_T + (u - HIT_T) * 0.5), LEAD[atk]);
            whiff(poses[atk], u);
            dodge(poses[vic], "jab", u, side);
          } else {
            attack(poses[atk], e.kind, e.out === "hit" ? hitStop(u) : u, LEAD[atk]);
            if (e.out === "block") block(poses[vic], u, power / 10);
            else if (e.out === "dodge") dodge(poses[vic], e.kind, u, side);
          }
          if (e.out === "hit" && u >= HIT_T) {
            const after = Math.max(0, u - HOLD_END) * e.d;
            flash[vic] = react(poses[vic], e.kind, power, after, side) * (reduced ? 0.35 : 1);
          }
          // one-shot effects on the contact (keyed per event; the replay fires its own)
          const key = `${e.i}${replay ? "r" : ""}`;
          if (u >= HIT_T && lastHit !== key && (e.out === "hit" || e.out === "block")) {
            lastHit = key;
            const hy = e.kind === "kick" ? 0.8 : e.kind === "slam" ? 1.15 : 1.3;
            v.set(BASE_X[vic] + DIR[vic] * (e.out === "block" ? 0.42 : 0.32), hy, 0.25);
            if (e.out === "hit") {
              fx.spawnStar(e.hit, v, Math.min(1, power / 18), e.kind === "slam" || e.down || e.ko ? GOLD : PINK);
              const n = (e.kind === "jab" ? 3 : e.kind === "hook" ? 5 : e.kind === "kick" ? 6 : 9) + (e.down || e.ko ? 6 : 0);
              fx.spawnFeathers(e.i * 977 + plan.events.length * 13 + (round!.startedAt | 0) + (replay ? 7 : 0), e.hit, v.setY(hy - 0.15), -DIR[vic], n, bodyCol[vic].clone().multiplyScalar(1.25));
            } else fx.spawnStar(e.hit, v, 0.25, BLOCK_BLUE);
          }
          if (e.ko && ms >= e.hit) koLose(poses[vic], Math.min(1, (ms - e.hit) / 1600), now, Math.PI / 2 - 0.44);
        } else if (e.k === "clinch") {
          for (let i = 0; i < 2; i++) clinch(poses[i], stg.close, now, i, i === e.by);
        } else if (e.k === "circle") {
          for (let i = 0; i < 2; i++) {
            const feint = e.d > 1100 && e.i % 2 === i ? Math.sin(Math.min(1, Math.max(0, (u - 0.4) / 0.2)) * Math.PI) : 0;
            circle(poses[i], ms, i, LEAD[i], feint);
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
        // a knockdown: down from the blow, on the sand through the count, back up
        for (let i = 0; i < 2; i++) if (stg.down[i] > 0) floored(poses[i], easeInOut(stg.down[i]), now, Math.PI / 2 - 0.44);
      } else if (f.phase === "ko") {
        const koMs = ms - plan.koStart;
        koWin(poses[winner], Math.min(1, koMs / 1600), now);
        if (f.koPart === "celebrate") {
          // a lap of honour on the spot: more hops, wings beating
          const c = Math.min(1, (koMs - FIGHT.countMs - FIGHT.replayMs) / 500);
          poses[winner].y += Math.abs(Math.sin(koMs / 260)) * 0.1 * c * (reduced ? 0 : 1);
          poses[winner].turn += 0.3 * c;
        }
        koLose(poses[1 - winner], Math.min(1, (ms - plan.koHit) / 1600), now, Math.PI / 2 - 0.44);
      }
      if (real && real.phase === "ko" && !replay) {
        if (round!.won && koFired === 0) {
          koFired = 1;
          fx.spawnConfetti(plan.koStart + 180, v.set(BASE_X[winner], 1.45, 0.25));
        }
        if (round!.won && koFired === 1 && real.koPart === "celebrate") {
          koFired = 2;
          fx.spawnConfetti(plan.koStart + FIGHT.countMs + FIGHT.replayMs + 120, v.set(BASE_X[winner], 1.45, 0.25));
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
      // hp (the real clock's, not the replay's)
      const hp = real ? real.hp[i] / 100 : 1;
      hpShown[i] += (hp - hpShown[i]) * (1 - Math.exp(-dt * 10));
      const u = rings[i].mat.uniforms;
      u.uFill.value = hpShown[i];
      u.uPick.value = rim[i];
      u.uFlash.value = flash[i] * 1.6;
      u.uTime.value = now;
      // the rings follow the birds round the pit (corners, clinches)
      rings[i].mesh.position.x = birds[i].root.position.x;
      rings[i].mesh.position.z = birds[i].root.position.z;
    }

    // the pick spot and the win light
    pickBlend += ((st.pick >= 0 ? 1 : 0) - pickBlend) * (1 - Math.exp(-dt * 5));
    if (st.pick >= 0) {
      pickSpot.target.position.set(birds[st.pick].root.position.x, 0.7, birds[st.pick].root.position.z);
    }
    pickSpot.intensity = pickBlend * (high ? 30 : 26) * (real?.phase === "ko" && round && round.winner !== st.pick ? 0.35 : 1);
    if (winLight) {
      const on = real?.phase === "ko" && round?.won && !replay ? Math.min(1, real.koMs / 400) : 0;
      winLight.position.x = round ? BASE_X[round.winner] : 0;
      winLight.intensity = on * (8 + 3 * Math.sin(now * 6));
    }

    fx.update(ms, camera, reduced);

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
    if (real && plan && round) {
      const shot = shotAt(plan, real, raw, winner);
      key = shot.key;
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
          dist = fit(0.85, 1.35) * (1 - 0.04 * Math.min(1.5, drift));
          tx = fx0 * 0.6 + mid * 0.4;
          ty = 1.0;
          elev = 0.06;
          yaw = shot.focus === 1 ? -0.3 : 0.3;
          break;
        case "two":
          dist = fit(0.75, 1.05);
          tx = mid;
          ty = 0.85;
          elev = 0.14;
          yaw = shot.side * 0.32;
          break;
        case "down":
          // high over the bird where it actually lies (its face up, not its feet), from the pit's middle
          birds[shot.focus].torso.getWorldPosition(bodyAt);
          dist = fit(0.75, 1.05);
          tx = bodyAt.x * 0.85;
          tz = bodyAt.z;
          ty = 0.3;
          elev = 0.72;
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
          elev = 0.62;
          yaw = bodyAt.x < 0 ? 0.35 : -0.35;
          break;
        }
        case "replay": {
          const a = Math.min(1, shot.since / FIGHT.replayMs);
          dist = fit(0.58, 0.9);
          tx = mid;
          ty = 1.0;
          elev = 0.05;
          yaw = (winner === 0 ? -0.7 : 0.7) + (winner === 0 ? 1 : -1) * 0.3 * a;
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

    // the broadcast graphics
    const L = st.lineup;
    overlay.update(
      cam,
      round ? real : null,
      raw,
      { names: [L?.entrants[0]?.name ?? "Moncock", L?.entrants[1]?.name ?? "Moncock"], colors: [L?.entrants[0]?.colors.accent ?? "#ef4444", L?.entrants[1]?.colors.accent ?? "#f97316"], winner },
      reduced,
    );
  }

  function dispose() {
    overlay.dispose();
    bag.dispose();
    env?.dispose();
    env = null;
    key.shadow.map?.dispose();
  }

  return { group, update, bindEnv, dispose };
}
