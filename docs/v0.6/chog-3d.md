# Chog Fight 3D: v0.6 changes

What changed in the Chog Fight 3D show for v0.6 (all under `src/games/arena/ui/three/chog/` unless
rooted otherwise), the config values that came with it, and the dev hooks for looking at it.
Nothing here changes how a round is derived: the engine, the plan and the show clock are as they
were. The v2 golden (`chog-v3-golden`) and the v6 golden (`chog-v6`) pass unchanged.

## 1. Over the top rope (ring entry, cornermen)

Every crossing of the ropes is now a hop over the top rope, no ducking through.

- `ropes.ts` (new, three-free) is the rope model the hop and the tests share:
  - `RING` `{ half 1.5, apron 0.5, post 1.12, ropes [0.36, 0.66, 0.96] }` (same values as `set.ts`).
  - `ROPE` `{ r 0.02, line 1.46, sag 0.025, postR 0.048, finialY post + 0.03, finialR 0.068 }`.
  - `ropeY(i, along)`: the height of rope `i` at a point along its side (the sag).
  - `ROPE_HOP`: the hop's height profile (knots `u`/`h`, monotone cubic), the drop and spring knots
    and the horizontal ramp `way {a 0.2, b 0.92, p 0.3}`.
  - `CHOG_HOP {from 0.32, to 0.5, peak 0.95}` (a fighter: apron edge to inside, the feet's peak over
    the rope) and `CREW_HOP {from 0.2, to 0.4, peak 1.0}` (a cornerman).
  - `ropeHop(u, spec)` gives the hop at `u` (0..1): along-distance, height, and the plant / tuck /
    crouch / air weights. `vaultPose` turns that into a fighter's lean, squash, tucked legs and arms
    (gloves on the rope at the plant). `crewLean` does the same for a cornerman.
- `entrance.ts`:
  - `STEPS = { x 1.08, z0 -2.24, z1 -1.58, n 3, halfWidth 0.26, top -0.06 }`: the steps end at the
    apron level (`top`), so the fighter takes off from the top step.
  - `WALK.ropes [6600, 7750]`, `toPose [7750, 8400]`, `posRing [8400, 9000]`: the hop gets its own
    leg (other legs unchanged; the walk-out cues in `walkout.ts` follow these).
  - The walker carries `vault: Hop | null` instead of `duck`.
- `ringside.ts`: cornerman 0 steps up onto the apron (`CREW_STEP 0.25`), hops in over the top
  rope (`CREW_HOP`) and back out (`CREW_OUT`, the same hop reversed); `CrewMan.duck` became `lean`.
- `world.ts` `OFF_ROPES { body 0.25, gap 0.012, knee 0.08, lifted [0.12, 0.35], hipY 0.3 }`: a soft
  clamp that keeps a standing fighter's torso inside the side and back ropes (a corner pose used to
  put the rope through its belly). It skips walkers not yet in the ring, lifted bodies (so the v5
  dive's climb is unchanged) and moves a mounted attacker with its defender.

## 2. Top-rope moves (v6 `flying` with `top: true`)

`moves.ts` `ropeDive()` stages a top-rope flying move inside the event's own `d` (3400-4200 ms),
up to the contact at `HIT_AT`; from the contact on it is the plain dive's pose exactly (the same
landing code). Plain dives use the same function with `SECOND_ROPE` (section 2b).

`TOP_ROPE`, as fractions of the time to the contact (the run and the set before
`timeline.TOP_ROPE.corner`, on the top rope facing the ring by `climb`, the leap from `perch`, so
the picture matches the rope-climb and top-leap sounds and the flat show):

| beat   | span             | what happens                                                      |
|--------|------------------|-------------------------------------------------------------------|
| run    | 0 - 0.20         | to its own back corner, facing the post                           |
| set    | 0.20 - 0.27      | crouch, gloves on the top rope                                    |
| spring | 0.27 - 0.50      | the climb: a foot onto the second rope, then up onto the two top ropes, a foot on each (`straddle`) |
| turn   | 0.50 - 0.58      | turns round on the ropes to face the ring (to `climb`)            |
| pose   | 0.58 - 0.67      | arms up for the crowd, then the crouch to load                    |
| leap   | 0.67 - 1         | the arc (`arc 0.42` m over the straight line) to the contact      |

Other values: `approach 0.44` (where the run stops, in from each rope line), `perch 0.225` (the
root's spot perched, in from each rope line), `perchY 0.92` (its height perched), `springY 1.1`,
`straddle 1.76`, `step 0.57` (the root's height with a foot on the second rope, the first step).
v0.6 slowed the climb: it was one 1.1 m hop over 0.27 - 0.40, up to 15 m/s at the shortest beat
(3400 ms); now the fastest the body rises is about 6 m/s.

`Place.spot` (`Spot {x, z, yaw, fwd, k}`) lets a move put a fighter anywhere in the ring for a
while (`k` blends from the normal fight line). Only the top-rope move uses it.

Camera (`world.ts`): during a top-rope move the flying shot widens to keep the corner and the
opponent in frame (`d = fit(1.55, max(1.6, gap / 2 + 0.75))`, target between them, `ty 1.36`).

## 2b. Plain dives off the second rope (v5 and v6 `flying` without `top`)

Until v0.6 a plain dive ran back to its own side ropes and "perched" on them, and its body went
through the side top rope; its lift off the canvas also jumped about 0.2 m in one frame at the
contact. Now it climbs its own back corner the way the top-rope move does, onto the second rope,
and leaps from there. `SECOND_ROPE` (fractions of the time to the contact):

| beat   | span          | what happens                                                         |
|--------|---------------|----------------------------------------------------------------------|
| run    | 0 - 0.24      | to its corner, facing the post                                       |
| set    | 0.24 - 0.27   | a quick crouch                                                       |
| spring | 0.27 - 0.50   | one step up onto the two middle ropes, turning round in the air to face the ring |
| pose   | 0.50 - 0.67   | arms up for the crowd, a light load (`load 0.45`)                    |
| leap   | 0.67 - 1      | from `timeline.TOP_ROPE.perch` (0.3 of the beat: where v5 always leapt) |

`approach 0.46`, `perch 0.27` (the torso clear of the top ropes beside its hips), `perchY 0.57`
(the feet on the middle ropes), `springY 0.64`, `arc 0.32`, `straddle 2.2`, `springTurn true`,
`step 0` (one step). At the shortest plain beat (2200 ms) the body rises at most about 6 m/s.
The timeline's rope parts (`rope`, the rope-climb and top-leap sounds, the flat show's rope text)
are only for `top` moves. A plain dive's one sound before the contact, `conductor.ts` "fly"
(`takeFlight`, at 0.35 of the time to the contact), lands in the step up onto the ropes, as it
landed in the hop onto the side ropes before.
During the leap the lift off the canvas blends into the contact's own, so nothing jumps. The
contact time, the landing and every event's timing are unchanged; the script, plan and show clock
are untouched. The camera frames the climb as it does the top rope's (a little lower).

`chog-top-rope.test.ts` `DIVE_GOLDEN` pins how plain dives look. It was re-pinned once for v0.6,
from 1905 frames / `1e04e0ca4629ca17ed177d6e` to 1905 frames / `20badde3ee9ed2f484c2d459`
(the climb, the blend, and the harder takedown / ground-and-pound / pin staging the fixture's
dive sits between).

## 2c. Takedowns, ground-and-pound and pins (staging only)

Same beats and the same contact frames; only the poses changed (`moves.ts`):

- **Double-leg:** a deeper level change on a wider base, a penetration step (the near knee drives
  in and down, the far leg pushes off), both arms round the thighs, the hips coming up under it
  (`hoist`): the other one is lifted off its feet and folded over the shoulder, arms flung, then
  driven across and dumped on its back.
- **Suplex:** the thrower dips its weight under (a crouch on a wide base) before driving up. The
  one thrown rises higher (lift 0.62), travels up over its head (`shift` 0.3 at the top of the
  arc, back to its spot for the landing), and the arms go up with it.
- **Slam:** a crouch to pick it up, up through the legs, held high (lift 0.7), then a step in and
  down to a knee as it drives it into the canvas.
- **Clothesline:** the head snapped back, the arms flung, the legs higher over the top; the
  runner's weight goes through it.
- **Spear:** the one speared is lifted off its feet by the shoulder in its middle, legs and arms
  thrown forward, carried back (`shift` -0.22, was -0.15) and driven down.
- **Ground-and-pound:** postured up for every punch (tall on the knees to load it), then the hips
  and the weight drive down behind the fist, the other hand posted on its chest. Underneath, the
  hips work to get out (a shrimp side to side, the knees up) and the head snaps back on each hit.
- **Pin:** a proper cover: the near arm hooks a leg, the far arm goes across the head, the legs
  spread wide behind for base, chest down. The referee's count is unchanged (`ringside.ts`).

## 2d. Power boost aura (v0.6 BoostFx)

`scenes/chog-fight.tsx` mounts `ui/three/boost/BoostFx` beside the world (`game="chog-fight"`, the
stage's quality, constrained and reduced-motion flags). `ChogWorld.fighterWorld(i, out)` gives
fighter i's body centre: its hips (the torso's pivot) raised to half the aura's height over its
feet, never below half that height, so the aura's floor follows it onto the ropes or into a lift.
`world.ts` `BOOST_BODY { height 1.35, radius 0.42, crowdRadius 3.6 }` sizes the aura to a chog and
puts the crowd's flashes in the second row of the stands. It costs nothing while no boost plays.

## 3. Branded fight gear (every fighter)

- `brandkit.ts` (new): a rash guard (SIMP CULT on the chest, MONAD + the fighter's name and
  number across the upper back), short sleeves with MONAD on both outer sides, and a SIMPCULT
  headband, all from one 512x256 canvas per fighter (`BRAND_TEX`), painted from the kit's colours
  (the corner's shade, darker on the body, side panels in the full shade, collar and hem in the
  trim). `GUARD` (y 0.39-0.78, 7 mm off the fur; sleeve 0.035 to -0.12 in arm space, r 0.073) and
  `HEADBAND` (`dy 0.15`, `h 0.064`, `scale 1.06`, `tip 0.12`; a band that hugs the head) shape it.
- `wardrobe.ts` `paintKit`: SIMP CULT (mark with the pink heart) on the front of the waistband, the
  name on the back of it, MONAD running down each side stripe (the side the camera sees), the
  number beside it. The singlet carries SIMP CULT on the chest and the name on the back.
- `rig.ts`: mounts the guard (no shadow of its own), the sleeves and the band on every fighter,
  hidden until the first kit paints them (`wear`). The old sweatband accessory no longer shows, so a look's "headband" gear and the kit's `headband`
  flag both read as the SIMPCULT band (`CHOG_GEAR` and `outfitFor` are unchanged).
- All marks come from `src/lib/brand/marks.ts` (`drawSimpMark`, `drawMonadMark` (the placeholder
  badge), `drawTextPrint`). Nothing is downloaded.

Cost: 4 draw calls per fighter (guard, 2 sleeves, band) and one 512x256 canvas.

## 4. Ring branding

- `ringbrand.ts` (new) `RING_BRAND`: printed sleeves on the middle and top ropes reading
  "MONAD × SIMPCULT" (`brandLockup`), the lockup on both faces (the ring side, and the outside turned
  round so it reads from there). Back sleeves `|x| < 0.8` (clear of the walk-in hop at x ±1.08),
  side sleeves `z` from -0.8 to 1.2 (clear of the cornerman's hop near z -1.14 and the front pads),
  `r 0.034`, a 1024x256 canvas (`texW`, `aspect 4`; half on constrained devices), the lockups'
  length chosen so the texels land square. (An apron banner was tried and dropped: no camera
  frames the apron's front.)
- `textures.ts` `MAT_BRAND { at [0.155, 0.845], h 64, maxW 0.45 }`: the lockup painted on the canvas
  behind the fighters and in front of them.

Cost: 1 draw call, one 1024x256 canvas (512x128 on constrained devices).

## Dev hooks (development builds only)

All read on `window` in `world.ts`, ignored in production:

- `__chogDemo = "top" | "moves" | "pre"`: plays a hand-made script from `demo.ts` in place of the
  live round (`top`: top-rope dives of every kind and outcome; `moves`: takedowns, slams,
  ground-and-pound, pins, plain dives; `pre`: the walk-in). `__chogDemoPlan` lists its events,
  `__chogT = ms` holds the demo at that time (otherwise it loops).
- `__chogEye = [x, y, z, tx, ty, tz]`: a fixed camera (eye and target) for close looks.
- `__chogSnap = true`: the camera jumps instead of easing (for stills).

## Tests

- `__tests__/chog-top-rope.test.ts`: the hop's shape; the ring walk (both corners, scales 0.94 /
  1 / 1.06) and the cornerman never touch a rope or a post (a sphere sweep, more than 4 mm clear),
  feet never move faster than 7 m/s vertically; every top-rope dive (d 3400 / 3800 / 4200, both
  corners, every kind and outcome) perches at its spot, is seamless at the contact, then is the
  plain dive exactly; the climb clears the ropes and the post's finial (the top rope and the
  second); every plain dive (d 2200 / 2400 / 2600, both corners, every kind and outcome) perches
  on its corner's second rope and runs into its contact without a jump, the lift included; plain
  dives match their digest; the spring and the leap start on `timeline.TOP_ROPE`'s `corner` and `perch`; real
  `fightScriptV6` high-flyer fights (through `fightPlan`, `plan.v3`) perch every top-rope move on its
  own corner and hand back to the fight line at the contact.

## Known, not changed

- The sleeves' MONAD wraps round the arm, so it reads best with the arms down; with the guard up it
  turns with the arm. The back and the legs carry the MONAD that reads from the main camera.
- The betting overlay covers the stage while bets are open (not in these files).
