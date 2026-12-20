# Casino characters (v0.6)

Three characters now live in the casino games. All are original and stylised, built in code from three.js primitives, like Keone. None are downloaded models.

| Where | Who | What she or he does |
|---|---|---|
| `/` (home hero) and `/games/slot` | Keone | Sits at the machine. Visitors pick his tee and mask in the hero's **Dress Keone** panel |
| `/games/roulette` | the croupier | Wears a MONAD + SIMP CULT tee. Pushes the wheel, launches the ball from her palm, watches it land, glances at the result |
| `/games/blackjack` | the dealer | Wears a vest with a pink bow tie and has Simp Cult heart, wordmark and MONAD tattoos on her arms and shoulder. Deals from the shoe, turns the hole card, sweeps the discards, pays and collects |

**Fairness.** The characters only **follow** the games. They never decide or time anything:

- The roulette ball plan (`ballPlan.ts`), the card deal order and timestamps (`scene.ts`) and the reels are unchanged.
- Every move is computed from the game's own events and timestamps, read-only.

Brand marks are painted on canvas with `drawSimpMark` / `drawMonadMark` / `drawTextPrint` from `src/lib/brand/marks.ts`. The MONAD mark is still the placeholder badge until the official logo is added there.

## Keone's look (tees and masks)

Code: `src/casino/character/look.ts` (store, no three.js), `outfit.ts` (meshes and prints), `Keone.tsx` (applies the look), `src/components/home/CharacterCustomizer.tsx` (+ `.module.css`).

| | |
|---|---|
| Tees | `plain` (Plain black, default), `simp` (SIMP CULT), `monad` (MONAD), `r3tard`, `skrumpeys`, `chog`, `molandak` |
| Masks | `none` (default), `keone` (Keone James), `bill` (Bill Monday Intern: a paper bag), `tunez` (Tunez: visor + headphones), `wrichkid` (John Wrichkid) |
| Storage | `localStorage["simp.keone.look"] = {"tee":…,"mask":…}`. Unknown values fall back slot by slot; the default look removes the key. Changes made in another tab arrive through the `storage` event |
| Server render | always the default look (`keoneLook.server()`), so there is no hydration mismatch |
| Customiser | a "Dress Keone" pill on the home hero. It is hidden until a live 3D stage is mounted (poster / low tier: no pill). It is mounted in `Hero.tsx` with one import and one JSX line |
| Slot page | the same saved look is applied to the seated Keone on `/games/slot`. Checked: with each mask, `__casinoLab.cells()` reports 0 of 15 reel points hidden per reel |
| Dev | `window.__keoneLook` (dev only) |

Each mask is a playful original with a nameplate, not a likeness. The panel says so: "Masks are playful originals, not likenesses."

## The shared woman builder

Code: `src/casino/character/croupier/`

- `build.ts`: looks, dimensions, geometry and materials caches, and the rig.
- `controller.ts`: the per-frame pose: two-bone arm IK, lean, breath, head look and glance, blinks, ponytail spring, face.
- `Croupier.tsx`: the R3F mount.
- `prints.ts`: the tee front, tattoos and blush canvases.

| Option | Where | Notes |
|---|---|---|
| `CroupierLook` | `build.ts` | `id`, `hair: "ponytail" \| "bob"`, hair / skin / top / trim / pants colours, `print` (the MONAD + SIMP CULT tee front), `vest` (satin vest, high collar, bow tie, gold buttons), `tattoos` |
| `ROULETTE_LOOK` | | dark ponytail, cream tee with the print |
| `BLACKJACK_LOOK` | | blonde bob, black vest, pink trim, tattoos |
| `croupierGeometry(q)` | | cached per quality tier (`high` / `mid`). The stages build it in their prepare jobs before the precompile |
| `croupierMaterials(look, env)` | | cached per look and environment map. The canvases (print 512×362, tattoos 512×512) are painted once |
| `buildCroupier(q, look, env)` | | the rig. Its root stays visible, because `three.compile` gathers lights with `traverseVisible`. The high tier adds a rim light; never add or remove lights after compile |
| `<Croupier drive onController visible reducedMotion castShadow …/>` | `Croupier.tsx` | `drive(ctl, dt)` runs in the same frame, just before `ctl.update`. It writes `ctl.goal` (world-space hand targets with weights, look, glance, lean, mouth, happy, browUp) and `ctl.rest.l/r` (the resting hands) |

The controller handles a scaled parent group: reach is measured in world units (`getWorldScale`). With reduced motion, breath, sway and the idle glance are off, and the moves get smaller.

The tattoos, painted at 90 % ink:

- right forearm: a heart and a "SIMP CULT" scroll
- left forearm: an outlined MONAD badge
- right shoulder: a heart, the SIMP mark and dots
- left upper arm: the MONAD wordmark and a small heart

## Roulette

Code:

- `src/games/roulette/ui/three/croupierMoves.ts`: pure choreography, no three.js. Tests in `__tests__/croupierMoves.test.ts`.
- `WheelStage.tsx`: the mount, the camera fit and the cues.
- `Wheel3D.tsx`: `handStart`, `flight()`, `hasBall()`, and the rail and apron behind the table.

| Constant | Value | Meaning |
|---|---|---|
| `CROUPIER.phi` | 140° | where she stands around the wheel. She faces the wheel (`rotation.y = phi + π`) |
| `CROUPIER.R` | 0.72 | distance from the wheel's axis |
| `CROUPIER.scale` | 0.8 | her size against the wheel |
| `CROUPIER.floorY` | −0.58 | her feet (below the table edge) |
| `HAND_START` | `{phi: CROUPIER.phi, r: 0.47, y: 0.165}` | where the ball starts on a fresh page (no ball on the wheel yet): in her right palm over the bowl lip. A ball already resting keeps starting where it rests |
| `PUSH` | reach .12, contact .12, release .34, lift .52, back .85 s | her **left** hand on the rotor ring, dragging the way the rim turns. `push()` is instant, so this is a gesture timed from the push |
| `FLICK` | lead .08, follow .14, back .7 s | the cue flick on her side when her palm can't reach the ball |
| `READY` | 0.22 s | her right hand moving to the ball (closed if she holds one, open if the ball is already on the wheel) |
| `HER_MIN` (WheelStage) | 0.6 | the camera frames the wheel and her together, unless that would shrink the wheel below 60 % of its own fit. In that case the wheel wins and she stands partly out of shot. On phones while betting (the short strip), the frame is the wheel alone |

**How the sync works.** The stage's wheel driver already receives the game's calls in order: `push`, `land(pocket)`, `highlight(pocket)`, `focus("bet")`. It records them in a `cues` object:

- `pushAt`
- `flight`: the plan that `land` just made, read back with `handle.flight()`: `start`, `tOrbit = start + pickup`, `end`, `ball(t)`
- `highlightAt` and `won`
- `betAt`
- `ballOnWheel`

Each frame, `croupierAt(cues, now)` turns those into hand targets:

- When the ball starts in her palm (`fromHand`), the palm follows `flight.ball(t)` exactly through the pickup, then lets go. The test holds the palm within 3 cm of the ball for both NORMAL and SHORT pickups.
- Otherwise she meets the ball if it is in reach, or flicks it.
- She watches it until `end + 1.6 s`.
- At the highlight she glances up, with a grin on a win.
- An error reply (no `land`) lowers her ready hand.

Measured in the page (headless Chrome on a real GPU, high tier):

- On a fresh page with an instant guest reply, the ball appears about 14 cm ahead of her palm. Her hand is still on its way from the felt. The palm closes to 1–3 cm within about 0.1 s and holds there through the pickup.
- On a second spin, the ball is picked up from its pocket and her hand meets it, also within 1–3 cm.

The landing pocket and timing come from `planBall`, as before. The test checks that `pocketUnder(rest.phi, rotor.angle) === pocket` and that the durations are unchanged.

**Visual-only change.** On a fresh page, the first spin's ball now starts from her palm instead of the fixed `(0.15, trackBallR, 0.16)` start. `planBall` solves the landing from any start, so the result and its timing are the same. The neon sign moved to make room for her.

**Fallbacks.** The flat wheel and the poster / low tier have no character.

## Blackjack

Code:

- `src/games/blackjack/ui/three/dealerMoves.ts`: pure choreography. Tests in `__tests__/dealerMoves.test.ts`.
- `Dealer.tsx`: `prepareDealer` and the mount.
- `TableStage.tsx`: the dealer is prepared once the kit exists and mounted at the play phase.
- `Rig.tsx`: the camera fit now includes her head.
- `layout.ts` and `Table.tsx`: the shoe, discard holder and sign moved.

| Constant | Value | Meaning |
|---|---|---|
| `DEALER` | `{x: 0, z: −0.68, floorY: −0.66, scale: 0.92}` | behind the chip tray, facing the player |
| `DEAL` | lead 200, pitch 150, settle 260 ms | her left hand at the shoe's mouth `lead` ms before each `card.at`, then a short pitch along the card's flight |
| `FLIP` | lead 170, after 220 ms | her right hand on the hole card around `flipAt` (the turn takes `T.flip`) |
| `SWEEP` | lead 180, after 200 ms | her right hand carries the old cards to the discard holder (`discard.at` … `+ T.sweep`) |
| `TRAY_MOVE` | lead 160, reach 260, after 220 ms | payouts from the tray and the house's collections (`stack.at` / `leaveAt`) |
| `SHOE_POS` / `SHOE_MOUTH` | `[0.47, 0, −0.39]` / `[0.38, 0.05, −0.335]` | moved in (was 0.6 / −0.3) so the shoe is within her reach. Cards still fly from the mouth on the same timestamps |
| `DISCARD_POS` | `[−0.47, 0, −0.39]` | moved in to match (was −0.6 / −0.3) |
| `SIGN_X` (Table.tsx) | −0.66 | the 21 sign moved left and turned toward the player, so it isn't behind her |
| `HEAD_TOP` (Rig.tsx) | wide 0.02, phone 0.06 | room kept above her crown in the frame (phone = aspect < 0.8) |

**How the sync works.** The game hook already writes every card's `at` / `flipAt`, the discard's `at` and each chip stack's `at` / `leaveAt` into the scene. `dealerAt(scene, now, quick)` reads those same timestamps each frame. The hands arrive `lead` ms before each event and leave `after` ms later. Nothing is scheduled by the dealer.

Outcome reactions:

- a grin on a win or blackjack
- raised brows and an "o" on a loss
- an idle glance every 11 s (none with reduced motion)

Her default look is across the felt to the player.

**Fallbacks.** The DOM table (low tier / no WebGL) has no dealer.

## Dev hooks (development builds only)

| Hook | |
|---|---|
| `window.__roulette.spin(n, {replyMs = 500, short = false, won = true})` | runs the game's own driver sequence with no bet: push, a reply after `replyMs`, land on `n`, highlight, back to betting |
| `window.__roulette.flight()` | the current ball flight (`start`, `tOrbit`, `end`, `fromHand`, `ball(t, out)` → `{phi, r, y}` in the wheel's frame) |
| `window.__roulette.land(n)` / `.push()` | call the wheel directly, **bypassing the driver**, so the croupier does not react to them. Use `spin()` to see her |
| `window.__roulette.croupier` | the roulette croupier's controller (`palmWorld()`, `goal`, `rest`) |
| `window.__bjDealer` | the blackjack dealer's controller |
| `window.__croupierLab.pose('loop' \| 'rest' \| 'reachL' \| 'reachR' \| 'glance')`, `.at(sec)` | the lab page |
| `window.__keoneLook` | Keone's look store |

## Lab page

`/lab/croupier` is dev only (`notFound()` in production). It shows both women behind a test table.

Query options:

- `?quality=high|mid`
- `?only=roulette|blackjack`
- `?view=front|three|close|back`

## Tests

- `src/casino/character/__tests__/look.test.ts`: tee and mask lists, the parser fallbacks, and the server-safe store.
- `src/games/roulette/ui/three/__tests__/croupierMoves.test.ts`:
  - the left hand drags the ring with the rotor
  - the palm stays on the ball through the pickup (NORMAL and SHORT)
  - the landing is untouched
  - poses are finite and within reach
  - reactions, reduced motion, and an error reply
- `src/games/blackjack/ui/three/__tests__/dealerMoves.test.ts`:
  - the left hand is at the mouth as each card leaves and pitches toward its spot
  - the right hand is on the hole card through the flip
  - the sweep reaches the holder as the cards do
  - every committed target is in reach
  - purity, the grin, and reduced motion

## Known limits

- With the croupier in frame, the roulette wheel is drawn a little smaller on desktop. Phones while betting are unchanged.
- The blackjack table is drawn at about 0.85× its old size so her head fits under the nav. On phones her head sits close to the "All games" badge.
- On `/games/slot` the camera looks over Keone's shoulder, so a mask like the paper bag fills the left of the frame from behind. The reels stay clear.
