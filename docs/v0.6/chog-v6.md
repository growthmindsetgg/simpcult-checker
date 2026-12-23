# Chog Fight v6: specialties and top-rope moves

Script version 6, for live Chog rounds locking at or after `LIVE.chogV6.at`. Each fighter now has one specialty. It changes how the fight looks and how the winner wins. It never changes who wins. Earlier Chog rounds still re-derive the v3 (version 5) or v2 fight they were shown with. Moncock stays on v2 for good, and the Derby is untouched.

## Fairness first

- The winner still comes from `fair.winnerFor`, using the lineup's weights (rating × condition). Specialties are not an input to it, so odds, payouts and RTP do not change. The sims measure the same 96.25 / 96.5 % they did before v6.
- The script comes from its own HMAC (`…:script:clientSeed:nonce`) plus the winner and the two specialties. The specialties are read by entrant id (`config.CHOG_SPECIALTY`). They are not added to the lineup, so every lineup and every pinned digest stays byte for byte.
- `engine.fightScriptV6` is a new generator. `fightScriptV3` (version 5) is untouched. The v2 and v5 pins, the Derby pins and the Moncock pins all pass unchanged.
- `CHOG_SPECIALTY`, `CHOG_V6` and `fightScriptV6` become derivation inputs once a v6 round has aired, because settlement re-derives the show length. From then on, change them only behind a new script version and cutover. You can add fighters, but never change an existing fighter's specialty.

## The specialties

| Fighter | Specialty | Why |
|---|---|---|
| Blush | Brawler | brawler profile |
| Iron Paw | Technician | technician profile |
| Velvet | Wrestler | pressure fighter who smothers and grapples |
| Spike | High-flyer | "Live Wire" |
| Midnight | Brawler | brawler profile |
| Sugar Rush | Striker | ninety-second storm |
| Brick | Striker | counter slam off the back foot |
| Zen | Technician | counter-puncher's patience |
| anyone else (a staked entrant one day) | Technician | `CHOG_SPECIALTY_DEFAULT` |

The pre-bet one-liners (`config.SPECIALTY_INFO`):

- **Striker** (KO artist): "Knockout artist: heavy hands and kicks, thrown in bunches. Most of its wins come by KO."
- **Brawler** (slams and ground-and-pound): "Slams, clotheslines and ground-and-pound: drags you down and hammers you there. Wins by KO or by pin."
- **Wrestler** (takedowns and pins): "Takedowns, suplexes and covers: puts you on your back and keeps you there. Most of its wins come by the three-count."
- **High-flyer** (top-rope and flying moves): "Climbs the corner and dives off the top rope: spectacular when it lands, a wipeout when it misses. Wins by flying KO or a pin off the top."
- **Technician** (out-points people): "Jab, defence and control: out-lands you round after round and stuffs your shots. Most of its wins go to the judges."

## How it ends (the winner's specialty)

The ending is drawn from the winner's specialty table. Then the round of a KO or pin is drawn from the same specialty's round table.

| Winner | KO | pin | decision | KO round 1/2/3 | pin round 1/2/3 |
|---|---|---|---|---|---|
| Striker | 64 | 6 | 30 | 30/35/35 | 15/35/50 |
| Brawler | 45 | 36 | 19 | 20/35/45 | 15/35/50 |
| Wrestler | 12 | 58 | 30 | 20/35/45 | 22/35/43 |
| High-flyer | 38 | 42 | 20 | 20/35/45 | 15/35/50 |
| Technician | 22 | 10 | 68 | 10/30/60 | 10/30/60 |

Share of wins by specialty over real lineups (200,000 lineups):

| Specialty | Share of wins | Fighters |
|---|---|---|
| Striker | 24.9 % | Brick 14.4, Sugar Rush 10.5 |
| Brawler | 25.0 % | Midnight 12.6, Blush 12.3 |
| Technician | 25.7 % | Iron Paw 13.8, Zen 11.8 |
| High-flyer | 13.1 % | |
| Wrestler | 11.4 % | |

Overall mix:

| | KO | pin | decision |
|---|---|---|---|
| On paper | 39.2 | 25.1 | 35.7 |
| **Measured** (100,000 real lineups, real winners) | **38.9** | **25.4** | **35.7** |
| v5 target | 40 | 25 | 35 |

Measured by winner's specialty (100,000 fights):

| Winner | KO | pin | dec | KO round 1/2/3 | pin round 1/2/3 |
|---|---|---|---|---|---|
| Striker | 63.7 | 6.1 | 30.1 | 29.4/35.4/35.2 | 14.5/32.9/52.5 |
| Brawler | 44.6 | 36.1 | 19.3 | 19.8/34.5/45.7 | 15.3/35.9/48.8 |
| Wrestler | 11.8 | 58.3 | 29.9 | 20.6/33.3/46.2 | 22.1/34.6/43.4 |
| High-flyer | 38.4 | 42.0 | 19.6 | 19.2/35.1/45.8 | 14.0/34.3/51.8 |
| Technician | 22.1 | 10.2 | 67.7 | 10.1/29.3/60.6 | 9.8/28.8/61.5 |

## How each one fights (its own moves, win or lose)

This is `config.CHOG_V6.style`. Each field's doc comment also gives v5's value for comparison.

| | chains 1st/2nd/3rd (1st from HP) | GnP | cover | fly up/down, 2nd | lands | TOP | koFly | pinFly | kdFly | sprawl | HP/blow | combo |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Striker | .30/.15/.20 (12) | .40 | .25 | .10/.05, 0 | .65 | .12 | .06 | .15 | .06 | .32 | 9.5 | .55 |
| Brawler | .80/.50/.50 (12) | .85 | .35 | .16/.08, 0 | .70 | .15 | .10 | .10 | .12 | .18 | 8.5 | .40 |
| Wrestler | .95/.70/.60 (8) | .45 | .60 | .08/.04, 0 | .65 | .10 | .05 | .05 | .05 | .15 | 7.0 | .30 |
| High-flyer | .35/.20/.20 (12) | .35 | .45 | .80/.55, .40 | .80 | .85 | .60 | .75 | .55 | .15 | 7.5 | .45 |
| Technician | .40/.20/.20 (12) | .40 | .30 | .06/.03, 0 | .65 | .10 | .03 | .05 | .03 | .45 | 4.8 | .38 |

The style also sets more for each specialty:

- the takedown mix and the move a pin comes off
- the strike mix (jab / hook / kick / slam)
- the blow that ends a KO
- the "lands nothing" filler mix: blocked, slipped, whiffed, clinch, stuffed shot, flying wipeout, footwork
- evasion: how often the other fighter's shots are slipped

Measured per fight, win or lose (100,000 real lineups):

| | flying | off the top | takedowns tried | landed | GnP | blows landed | accuracy | HP per blow |
|---|---|---|---|---|---|---|---|---|
| Striker | 0.29 | 0.03 | 1.16 | 0.36 | 0.12 | 5.46 | 33.0 % | **8.8** |
| Brawler | 0.33 | 0.05 | 2.17 | 1.12 | **0.76** | 4.20 | 31.7 % | 8.1 |
| Wrestler | 0.12 | 0.01 | **3.25** | **1.60** | 0.51 | 3.77 | 35.1 % | 7.3 |
| High-flyer | **2.35** | **1.99** | 1.18 | 0.33 | 0.10 | 4.29 | 37.9 % | 7.4 |
| Technician | 0.14 | 0.01 | 1.27 | 0.45 | 0.15 | **6.26** | **40.0 %** | 6.1 |

How often a viewer sees a top-rope move:

- **25.4 %** of all Chog fights have at least one.
- 25 % of fights have a high-flyer (Spike), and 84.4 % of those fights have one.
- In fights without a high-flyer, 5.8 % have one.

## Top-rope moves

- A flying move with `top: true` is the walk to the corner, the climb, a moment on the top rope, and the leap. The beat lasts `CHOG_V6.topMs` = 3.4 to 4.2 s. A plain flying move is off the ropes and lasts `flyMs` (2.2 to 2.6 s, as in v5). A top-rope move that gets brought back down to fit a round lasts `plainFlyMs` (2.4 s).
- The event shape is v5's `flying` event plus `top: true`. Contact is still at `HIT_AT` through the beat, as for every flying move.
- Only flying moves ever carry `top`, and v5 never does. Both are tested.
- Each specialty's TOP value is the share of its flying moves that come off the top. That is 85 % for the high-flyer and 10 to 15 % for everyone else.
- A finishing flying KO, a pin off a flying move, a knockdown off one, and a flying wipeout filler can all come off the top rope.
- The parts of the move run in fractions of start to contact (`ui/timeline.TOP_ROPE`, `ropePartAt`):

| Part | Fraction |
|---|---|
| corner | 0 to 0.27 |
| climb | 0.27 to 0.58 |
| perch | 0.58 to 0.67 |
| leap | 0.67 to contact |

These match the 3D dive staging in `ui/three/chog/moves.ts` `flying()` (with `HIT_AT` 0.45), so the climb and leap sounds land on the 3D climb and leap.

- `fightFrame(...).move` carries `top` and `rope` (the part on now, or null once it has landed).
- A landed top-rope move gets its own callout: "TOP-ROPE ELBOW!", "CROSSBODY OFF THE TOP!" or "KNEE OFF THE TOP!".
- Sound (`ui/conductor.ts`, `ui/sound.ts`): `rope-climb` plays at the corner moment, with ropes creaking and the room rising. `top-leap` plays at the perch moment, with a rush of air and the room going up. They replace the plain "fly" take-off, and they also play when the dive is the KO.
- The 2D show (`ui/FlatShow.tsx`) shows each fighter's specialty under its name on v6 rounds. During a top-rope move it shows "TO THE CORNER…", "UP THE ROPES…", "UP TOP!" and "OFF THE TOP!", and lifts the flyer's card.

## Every show fits the live window (worst case)

v6 keeps v5's show format:

- every round runs to its bell in exactly `CHOG_V3.roundMs` (24 s)
- a stopped round is shorter
- breaks are 8 s at most
- outros: KO 9 s, pin 9 s, decision 18 s

So the longest possible show is 3.2 + 3 × 24 + 2 × 8 + 18 = **109.2 s**, inside `LIVE.showMaxMs["chog-fight"]` (110.2 s). The same holds for v5.

That only holds if a round's moves always fit its room: 23.7 s for a stopped round, 22.5 s for one that goes to the bell. Top-rope beats are long, so after v5's trim (drop moves that deal nothing, then fold units into others), `buildRoundV6` brings top-rope moves back down to plain 2.4 s flying beats, one at a time, until the round fits. With every top-rope move down, the longest finishing KO round is:

- 1.5 s for the opening
- 7.42 s for the finish
- 2 × 4.82 s for the two knockdown units that can't be folded
- 3.94 s for the largest remaining unit

That comes to about **22.5 s**, which is under the 23.7 s room. The longest finishing pin round is about 21.1 s. The longest decision round is about 18.6 s, under its 22.5 s room. Fillers never go past the target, so a round never runs over.

This arithmetic was worked out before the last tuning (the wrestler's `chainMin` 8, the technician's 4.8 HP per blow). Those change how often units appear, not the longest unit or which units can't fold, so the bound stands. The large sample below checks it anyway.

Measured:

- **1,500,000 fights** (all 25 pairings × 60,000, either corner winning): longest show **109,198 ms**. No round to the bell was off 24 s. The longest stopped round was exactly 23,700 ms, which is its room: a stopped round is filled up to `min(room, target)`, and one that overflowed would show up longer than that.
- 100,000 fights over real lineups: longest show 109,194 ms.
- The tests cover all 25 pairings × 160 fights plus 20,000 of the heaviest pairings (high-flyer / wrestler / brawler against high-flyer / wrestler), and assert every round and a worst case ≤ 109,200 ms.
- The sim selftest adds 400 live-path v6 rounds.

## Cutover

- `LIVE.chogV6 = { at: Date.UTC(2026, 11, 20, 21, 30, 0) }`: the first v6 round is the Chog lock at 21:30 UTC on 2026-12-20, slot 834.
  - It was set at the v0.6.0 deploy with about two hours' margin (the release merged before 20:30 UTC).
  - It is pinned in `live/__tests__/derby-field5.test.ts`. Never move it: v6 rounds have aired from it.
  - `chogV6SlotFor(at)` gives the first v6 slot. For reference, slot 775 is the round that locked at 16:35 UTC on 2026-12-20.
- `liveScriptVersion(game, slot, chogFrom = chogV3Slot, chogV6From = chogV6Slot)` checks v6 first. It returns 6 for Chog from the v6 slot, 5 from the v3 slot, and otherwise what it always did. Moncock stays 3 (the v2 fight), and the Derby's versions don't move.
- The dev-only override `NEXT_PUBLIC_CHOG_V6_AT` takes ms or an ISO date and works like `NEXT_PUBLIC_CHOG_V3_AT`. It is read only when `NODE_ENV === "development"`, so a production build, the tests and a bare script all get the real `at`.
- `fair.scriptFor(..., 6)` gives Chog a v6 fight. For Moncock it gives the v2 fight, byte for byte. `scriptVersionOf` returns 6. `verifyRound` doesn't read scripts, so nothing changes there.

## The judges from script version 7 (v0.7.6)

Version 7 is the version 6 fight, blow for blow: the same digest, the same draws and the same winner. Only the way a
decision is scored is new (`engine.cardsOfV7`, numbers in `config.CHOG_V7.judges`).

**Why:** before it, a decision had only 22 possible sets of cards, and about 45% of them were three identical cards.

Each of the three judges now scores every round alone:

| Round | Scored |
|---|---|
| With a knockdown | 10-8 to the one who scored it, 10-9 in 24% of cases |
| Clear, won by 13 or more damage | 10-9, or 10-8 in 22% of cases |
| Clear | 10-9 to the one who did more damage |
| Narrow (9 damage or less apart, no knockdown) | the other way in 14% of cases |
| Close (`CHOG_V3.closeDmg` or less, no knockdown) | even (10-10) in 6% of cases, the other way in 34% |

**The right winner is always declared.** The seed picks the winner before anything is scored. A card is kept only if it
agrees with the decision: all three for the winner, or in a split exactly one for the loser, and never the last one read.
A set of three equal cards is drawn again. If no draw fits after 24 tries, version 6's rule stands in.

**Checked over 6,000 fights:** 273 different sets of cards, no set of three equal cards, no wrong winner.

**On screen** every card names its sides, for example "28 RED – 29 BLUE" (`ui/timeline.ts` `cardLabel`).

**Cutover:** `LIVE.chogV7.at`, pinned in `live/__tests__/derby-field5.test.ts`. Never move it once rounds have aired from it.
Tests: `live/__tests__/chog-v7.test.ts`.

## Pre-bet details

- `live/form.ts`: on v6 Chog rounds only (`isChogV6(game, slot)`), every guide entry gets `specialty: { k, label, short, line, wins: { ko, pin, decision } }`, and the matchup opens with a "Specialties" note. That note covers both specialties, what each means, how each tends to win, and a line on how the two meet (`specialtyClash`). Moncock's guide keys are unchanged (they are pinned).
- `ui/FormGuide.tsx`, in the fight card:
  - each corner shows a specialty chip, and the profile style is hidden when it says the same word
  - a "specialties · how each one fights" block shows the one-liner and a KO / pin / decision bar of how its wins come
  - a note says a specialty shapes how a fight goes, never who wins
  - the outdated line "every fight goes to the third and ends by stoppage" is fixed
- `cardLine(entry)` now also returns `spec` (for example "Wrestler · takedowns and pins") and `specLine` (the one-liner) for the contestant cards in `LiveArena`. That file belongs to the ui agent: see the report.

## Tests

- `src/games/arena/__tests__/chog-v6.test.ts`:
  - the specialty tables
  - per-specialty endings and rounds
  - the overall mix over real lineups and `winnerFor`
  - move signatures per specialty
  - top-rope frequency
  - every round and the worst-case show
  - script self-consistency (HP, KO, the three-count, cards, covers, knockdowns)
  - purity, and that the winner is independent of specialties
  - v5 has no `top`
  - rope parts, sound cues and callouts
  - golden digest
- `src/games/arena/live/__tests__/chog-v6-cutover.test.ts`:
  - cutover slot sanity
  - versions by slot, including Moncock and the Derby
  - the dev override
  - live-path v6 digest
  - v5 rounds up to the cutover are unchanged
  - same winner as v5, and the show inside the window
  - Moncock's version 6 is its v2 fight
- `src/games/arena/sim/selftest.ts`: version-6 checks, including 400 live-path v6 rounds with a worst case ≤ 109.2 s.

## Not yet seen on screen

On the dev server with `NEXT_PUBLIC_CHOG_V6_AT`, the specialty chips, the specialty block, the matchup note and the specialty labels in the 2D show have been checked in the browser. A top-rope dive in the 2D show (the status text and the lifted card) has not been watched live, because the shared browser pane ran the tab in the background and froze the show clock. Those frames are covered by tests: rope parts in order, callouts and sound cue times. The 3D scene has its own dev demo (`window.__chogDemo = "top"`, in `ui/three/chog/demo.ts`).
