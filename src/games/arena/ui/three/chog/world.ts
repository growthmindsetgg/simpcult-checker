/**
 * The Chog Fight world: builds the set, the two fighters and the effects as one plain three.js
 * graph, and advances everything from `arenaShow` once per frame. React only mounts it.
 *
 * During a round every pose, flash, shake and HP value is a pure function of the show clock
 * (`arenaShow.elapsed()`), so the 3D show ends exactly when the shell's timeline does. Between
 * rounds the fighters ease back to their idle from wherever the last show left them.
 */
import { Group, MathUtils, Mesh, MeshStandardMaterial, PerspectiveCamera, Vector3, type Texture, type WebGLRenderer } from "three";
import type { FightScript, Lineup } from "../../../engine";
import { arenaShow } from "../../showStore";
import { FIGHT, fightFrame } from "../../timeline";
import { Confetti, DizzyStars, Dust, FloorDisc, HpBar, ImpactStar } from "./fx";
import { DEFAULT_COLORS, STANCE_X } from "./palette";
import { Pose, impactMs, powerOf, relax, showPoses, smooth, type ShowSample } from "./pose";
import { ChogFighter, ChogKit } from "./rig";
import { RingSet } from "./set";

export type Tier = { quality: "high" | "mid"; constrained: boolean; reducedMotion: boolean };

const damp = (a: number, b: number, lambda: number, dt: number) => MathUtils.damp(a, b, lambda, dt);

export class ChogWorld {
  group = new Group();
  private kit = new ChogKit();
  private set: RingSet;
  private fighters: [ChogFighter, ChogFighter];
  private poses: [Pose, Pose] = [new Pose(), new Pose()];
  private idle: [Pose, Pose] = [new Pose(), new Pose()];
  private bars: [HpBar, HpBar] = [new HpBar(), new HpBar()];
  private discs: [FloorDisc, FloorDisc];
  private star = new ImpactStar();
  private confetti: Confetti;
  private dizzy = new DizzyStars();
  private dust: Dust | null = null;
  private lineup: Lineup | null | undefined = undefined;
  private colors = DEFAULT_COLORS.map((c) => ({ ...c }));
  // damped state (between rounds, and the camera's base)
  private pick = [0, 0];
  private barA = 0;
  private conf = { age: -1, fade: 0, x: 0 };
  private dizzyAmt = 0;
  private cam = { d: 4, tx: 0, ty: 0.7, el: 0.2, az: 0, init: false };
  private v = new Vector3();
  private v2 = new Vector3();
  private warm = true;

  setReducedMotion(v: boolean) {
    this.tier = { ...this.tier, reducedMotion: v };
  }

  constructor(private tier: Tier) {
    const high = tier.quality === "high";
    this.set = new RingSet(tier.quality, tier.constrained);
    this.fighters = [new ChogFighter(0, this.kit, high), new ChogFighter(1, this.kit, high)];
    this.discs = [new FloorDisc(high ? 0.42 : 0.62), new FloorDisc(high ? 0.42 : 0.62)];
    this.confetti = new Confetti(tier.constrained ? 70 : high ? 180 : 110);
    if (high) this.dust = new Dust(90);
    this.group.add(this.set.group, ...this.fighters.map((f) => f.root), ...this.discs.map((d) => d.mesh), ...this.bars.map((b) => b.mesh), this.star.mesh, this.confetti.mesh, this.dizzy.mesh);
    if (this.dust) this.group.add(this.dust.points);
    this.bars[1].mesh.material.uniforms.uMirror.value = 1;
    this.recolor(null);
  }

  private recolor(l: Lineup | null) {
    for (const s of [0, 1] as const) {
      const c = l?.entrants[s]?.colors ?? DEFAULT_COLORS[s];
      this.colors[s] = { ...c };
      this.fighters[s].setColors(c.body, c.accent);
      this.bars[s].mesh.material.uniforms.uColor.value.set(c.accent).multiplyScalar(1.25);
    }
  }

  /** fighter's stage x right now (stance plus its step along the fight line) */
  private fighterX(s: 0 | 1) {
    const dir = s === 0 ? 1 : -1;
    return (s === 0 ? -STANCE_X : STANCE_X) + dir * this.poses[s].fwd;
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
    const round = st.round && st.round.script.kind === "fight" ? st.round : null;
    const script = round ? (round.script as FightScript) : null;
    let ms = round ? arenaShow.elapsed() : -1;
    if (round && devMs !== null) ms = devMs;
    const rm = this.tier.reducedMotion;

    /* poses */
    let sample: ShowSample | null = null;
    if (round && script) {
      sample = showPoses(this.poses, script, round.winner, ms, t, st.pick, rm);
    } else {
      const k = this.warm ? 1 : 1 - Math.exp(-5 * dt);
      for (const s of [0, 1] as const) {
        relax(this.idle[s], t, s, st.pick === s);
        this.poses[s].lerp(this.idle[s], k);
        this.poses[s].face = this.idle[s].face;
        this.poses[s].eyes = this.idle[s].eyes;
      }
    }
    this.warm = false;
    this.fighters[0].apply(this.poses[0]);
    this.fighters[1].apply(this.poses[1]);

    /* floor discs follow the feet; the pick ring glows under the backed fighter */
    for (const s of [0, 1] as const) {
      const d = this.discs[s];
      // the disc sits under the body's middle, wherever the pose has taken it (a KO'd chog included)
      this.fighters[s].torso.getWorldPosition(this.v);
      d.mesh.position.x = this.v.x;
      d.mesh.position.z = this.v.z;
      const fallen = this.poses[s].fall;
      d.mesh.material.uniforms.uSpread.value = 1;
      d.mesh.scale.setScalar(1 + fallen * 0.5);
      this.pick[s] = damp(this.pick[s], st.pick === s ? 1 : 0, 6, dt);
      d.mesh.material.uniforms.uPick.value = this.pick[s];
      d.mesh.material.uniforms.uTime.value = t;
    }
    const picked = st.pick === 0 || st.pick === 1 ? (st.pick as 0 | 1) : null;
    const pickI = picked !== null ? (round ? 14 : 24) : 0;
    this.set.pick.intensity = damp(this.set.pick.intensity, pickI, 5, dt);
    if (picked !== null) {
      const px = this.fighterX(picked);
      this.set.pickTarget.position.set(px, 0.6, 0);
      this.set.pick.position.set(px * 0.6, 4.2, 2.4);
    }

    /* HP bars, the impact star, the shake */
    this.barA = damp(this.barA, round ? 1 : 0, 6, dt);
    let trauma = 0;
    if (round && script && sample) {
      const blowsBefore = sample.phase === "fight" ? sample.blow : script.blows.length;
      for (const s of [0, 1] as const) {
        const u = this.bars[s].mesh.material.uniforms;
        u.uHp.value = sample.hp[s] / 100;
        u.uGhost.value = sample.hp[s] / 100;
        u.uFlash.value = 0;
      }
      if (sample.phase === "fight" && sample.blow >= 0) {
        const b = script.blows[sample.blow];
        const def = (1 - b.by) as 0 | 1;
        const before = fightFrame(script, impactMs(sample.blow) - 1).hp[def];
        const landed = sample.w >= 0.45;
        if (landed) {
          const u = this.bars[def].mesh.material.uniforms;
          u.uGhost.value = MathUtils.lerp(before, sample.hp[def], smooth(0.62, 0.97, sample.w)) / 100;
          u.uFlash.value = Math.exp(-(ms - impactMs(sample.blow)) / 90);
        }
      }
      // impact star at the contact point
      const i = sample.phase === "fight" ? sample.blow : script.blows.length - 1;
      if (i >= 0) {
        const b = script.blows[i];
        const def = (1 - b.by) as 0 | 1;
        const age = (ms - impactMs(i)) / 1000;
        const f = this.fighters[def];
        if (b.kind === "kick") f.torso.localToWorld(this.v.set(0, 0.2, 0.15));
        else f.headWorld(this.v);
        if (b.kind === "slam") this.v.y += 0.18;
        this.v.x += (def === 0 ? 1 : -1) * 0.2;
        this.v.z += 0.12;
        this.star.show(this.v, age, powerOf(b), i, camera);
      }
      // trauma from the latest two impacts and the KO thud
      for (let j = Math.max(0, blowsBefore - 1); j <= Math.min(script.blows.length - 1, blowsBefore); j++) {
        const age = ms - impactMs(j);
        if (age < 0) continue;
        const b = script.blows[j];
        const amp = 0.2 + 0.42 * powerOf(b) + (b.kind === "slam" ? 0.2 : 0);
        trauma += amp * Math.exp(-age / 170);
      }
      if (sample.phase === "ko") {
        const thud = ms - (FIGHT.introMs + script.blows.length * FIGHT.blowMs + 0.3 * FIGHT.outroMs);
        if (thud >= 0) trauma += 0.5 * Math.exp(-thud / 200);
      }
    } else {
      this.star.show(this.v, -1, 0, 0, camera);
    }
    for (const s of [0, 1] as const) {
      const bar = this.bars[s];
      bar.mesh.material.uniforms.uAlpha.value = this.barA;
      bar.mesh.visible = this.barA > 0.01;
      bar.mesh.position.set((s === 0 ? -1 : 1) * 0.84, 1.74, 0.1);
      bar.mesh.quaternion.copy(camera.quaternion);
    }

    /* KO: dizzy stars over the loser, gold confetti when the player backed the winner */
    const koT = sample?.phase === "ko" ? sample.koT : 0;
    if (round && sample?.phase === "ko") {
      const loser = (1 - round.winner) as 0 | 1;
      this.fighters[loser].headWorld(this.v2);
      this.v2.y += 0.24;
      this.dizzyAmt = smooth(0.35, 0.6, koT);
      this.dizzy.update(t, this.v2, this.dizzyAmt);
      if (round.won) {
        const burst = FIGHT.introMs + script!.blows.length * FIGHT.blowMs + 0.18 * FIGHT.outroMs;
        this.conf.age = (ms - burst) / 1000;
        this.conf.fade = 1;
        this.conf.x = round.winner === 0 ? -STANCE_X : STANCE_X;
      }
    } else {
      this.dizzyAmt = damp(this.dizzyAmt, 0, 8, dt);
      this.dizzy.update(t, this.v2, this.dizzyAmt > 0.02 ? this.dizzyAmt : 0);
      if (!round) {
        this.conf.fade = damp(this.conf.fade, 0, 5, dt);
        if (this.conf.fade < 0.02) this.conf.age = -1;
      } else this.conf.age = -1;
    }
    this.v.set(this.conf.x, 1.35, 0.05);
    this.confetti.update(this.conf.age, this.v, this.conf.fade);

    if (this.dust) {
      const u = this.dust.points.material.uniforms;
      u.uTime.value = rm ? 0 : t;
      u.uScale.value = bufferHeight * 1.1;
    }

    /* camera: framed for the canvas aspect, pushed in through the show, shaken on impacts */
    const tanH = Math.tan(MathUtils.degToRad(camera.fov / 2));
    let d = Math.max(1.1 / tanH, 1.66 / (tanH * aspect));
    let tx = 0;
    let ty = 0.88;
    const el = 0.2;
    let az = rm ? 0 : 0.07 * Math.sin(t * 0.16);
    if (round && sample) {
      if (sample.phase === "intro") {
        const a = smooth(0, FIGHT.introMs, ms);
        d *= 1.06 - 0.08 * a;
        az *= 1 - a;
      } else if (sample.phase === "fight") {
        d *= 0.98;
        tx = 0.3 * ((this.fighterX(0) + this.fighterX(1)) / 2);
        az = 0;
      } else {
        const c = smooth(0.05, 0.55, koT);
        const wx = round.winner === 0 ? -STANCE_X : STANCE_X;
        // on narrow (phone) frames the width term binds: pull back further and lean toward the
        // fallen loser so the whole sprawl stays in frame
        const narrow = MathUtils.clamp((1.5 - aspect) / 0.35, 0, 1);
        d *= 0.98 + (0.06 + 0.1 * narrow) * c;
        tx = wx * (0.04 - 0.14 * narrow) * c;
        ty = 0.88 - 0.04 * c;
        az = (round.winner === 0 ? -1 : 1) * 0.06 * c;
      }
    }
    const lam = round ? 3.2 : 2;
    const C = this.cam;
    if (!C.init) {
      Object.assign(C, { d, tx, ty, el, az, init: true });
    } else {
      C.d = damp(C.d, d, lam, dt);
      C.tx = damp(C.tx, tx, lam, dt);
      C.ty = damp(C.ty, ty, lam, dt);
      C.el = damp(C.el, el, lam, dt);
      C.az = damp(C.az, az, lam, dt);
    }
    camera.position.set(C.tx + Math.sin(C.az) * Math.cos(C.el) * C.d, C.ty + Math.sin(C.el) * C.d, Math.cos(C.az) * Math.cos(C.el) * C.d);
    camera.lookAt(C.tx, C.ty, 0);
    const shake = Math.min(1, trauma) ** 2 * (rm ? 0.25 : 1);
    if (shake > 1e-4) {
      const sm = ms > 0 ? ms : 0;
      camera.translateX(0.055 * shake * Math.sin(sm * 0.047));
      camera.translateY(0.04 * shake * Math.sin(sm * 0.061 + 1));
      camera.rotateZ(0.016 * shake * Math.sin(sm * 0.033 + 2));
    }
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
    this.kit.dispose();
    this.bars.forEach((b) => b.dispose());
    this.discs.forEach((d) => d.dispose());
    this.star.dispose();
    this.confetti.dispose();
    this.dizzy.dispose();
    this.dust?.dispose();
  }
}
