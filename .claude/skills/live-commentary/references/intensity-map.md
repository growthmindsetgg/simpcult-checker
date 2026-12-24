# Intensity map: what each moment should sound like

`Call.intensity` (0 to 3) decides how a line is said (`ui/delivery.ts`: pace, pitch, loudness,
beats, the crowd and the sting). When a slot or draft doesn't set it, `core.ts` derives it from
the slot's priority with `intensityOf`: priority 9 or more gives 3, 7 or more gives 2, 5 or more
gives 1, anything lower gives 0.

Priority answers "which line wins the slot". Intensity answers "how excited is the caller". The
two are different questions, so every slot below should set `intensity` explicitly. Set it in
the `add(...)` extra or on the returned `Draft`, using the "wanted" column.

- "Now" is what the engine produces today. The priorities come from `race.ts`, `fight.ts` and
  `walkout.ts` as of this branch.
- Tiers: 0 steady, 1 lifted, 2 surge, 3 peak.
- A bold "wanted" value is a change from today.

## The arc

Real callers aren't excited all the time. Excitement follows the event's structure:

- In a race, it builds from calm through the back straight and the last lap to a peak in the
  final strides, then drops suddenly after the line (Trouvain and Barry 2000).
- In a fight, it spikes on knockdowns, falls back between them, and peaks at the knockout and
  the count.

Two consequences:

- Keep the middle of a show mostly at 0 and 1, so 2 and 3 stand out. A good race spends about
  half its lines at 0 or 1. A good fight round has zero to two lines at 2 or more unless
  someone is knocked down.
- After the peak, step down. Placings, replays and verdicts are lower than the result line.

## Molandak Derby (`race.ts`)

| Pool (kind) | Fires when | Priority | Now | Wanted | Why |
|---|---|---|---|---|---|
| `off` / `off2` | the start | 9 | 3 | **2** | The start is exciting but the race isn't. Leave room to climb |
| `early`, `early.level` | +2.6 s, first positions | 5 | 1 | 1 | Informative, alert |
| `order*` | fills the gaps, the running order | 1 | 0 | 0 | Steady, front to back |
| `lead` | a lead change, early or middle | 7 | 2 | 2 | A takeover. It must sound different from `order` |
| `lead.late` | a lead change after `turnAt` | 8 | 2 | **3** | A late lead change is a race-winning moment |
| `duel` | two runners level for the lead | 7/8 | 2 | 2, **3** after `turnAt` | |
| `pass` | a move into second or third | 5 | 1 | 1, **2** after `turnAt` | |
| `move`, `move.last` | a runner gains several places, or from last | 6 | 1 | **2** | "Coming from the back" is what the owner asked to hear |
| `gap` | the leader's margin grows | 4 | 0 | **1** (0 if 6 L or more) | Someone going clear is news; a runaway is not |
| `closing` | a chaser cuts the gap | 5 | 1 | 1, **2** after `turnAt` | |
| `bunch`, `bunch3` | the field compresses | 3 | 0 | **1** | Tension building |
| `lap`, `lap.level` | a lap marker | 6 | 1 | 1 (`lap.level` **2**) | |
| `bell`, `bell.level` | one lap to go | 8 | 2 | 2 (`bell.level` **3**) | A stage reset. Pitch jumps here |
| `turn`, `.wide`, `.level` | the leader reaches `turnAt` | 6 | 1 | **2** (`.wide` 1, `.level` **3**) | |
| `straight`, `.wide`, `.level` | the leader reaches `homeAt` | 6 | 1 | **2** (`.wide` 1, `.level` **3**) | The crescendo starts |
| `surge` | a late burst of pace | 7 | 2 | 2, **3** after `homeAt` | |
| `fade` | a runner drops back late | 6 | 1 | 1 | The leader's fade is told by `lead` |
| `nearLine`, `.closing`, `.level` | 3.6 s from the line | 5 | 1 | **3** (`nearLine` 2 if the gap is 6 L or more) | The final strides: the top of the arc |
| `photo` | a photo finish, at the line | 10 | 3 | 3 | Short shout: "Photo!" |
| `result`, `photoQuick` | the judge's call | 10 | 3 | 3 | The reveal, two beats: "The print is in… {a}!" |
| `line` / `line.wide` | a clear finish | 10 | 3 | 3 / **2** | A runaway winner is a celebration, not a thriller |
| `placings`, `placings.two` | the next ones home | 8/7 | 2 | **1** | The decrescendo after the line |
| `pick.lead/near/mid/back` | the viewer's pick, mid-race | (weavePick) | 1 | 1 (`pick.back` 0) | |
| `pick.won` / `placed` / `lost` | after the result | (weavePick) | 1 | **2** / 1 / **0** | Celebrate a win warmly; don't gloat over a loss |

Race context modifiers, applied after the table and clamped to 0 to 3:

- After `turnAt` (0.85), pools marked "after `turnAt`" go up one step. After `homeAt` (0.945),
  `surge` goes up one.
- `.level` sub-pools late in the race (`bell.level`, `turn.level`, `straight.level`,
  `nearLine.level`) are 3. Level early is 1 or 2.
- `.wide` sub-pools are one step lower than the base pool. A runaway is calmer, except at the
  line, which is still 2.
- Match races (two runners) use the same tiers. Fewer events means each one counts.
- Nothing after `result` or `line` is above 2.

## Chog Fight (`fight.ts`)

| Pool | Fires when | Priority | Now | Wanted | Why |
|---|---|---|---|---|---|
| `intro` | t = 0, before the bell | 8 | 2 | 2 | Big-event announcement |
| `intro.fav` | +2.5 s, the favourite billing | 4 | 0 | **1** | |
| `round.first` | the first bell | 9 | 3 | **2** | Three peaks before a punch is thrown flattens the show |
| `round.mid` | the second bell | 9 | 3 | **1** (**2** if round one had a knockdown) | |
| `round.last` | the last bell | 9 | 3 | **2** | |
| `feel` | a lull | 1 | 0 | 0 | |
| `land` | a clean single strike | 3 | 0 | 0 | Steady, descriptive |
| `slip`, `whiff`, `block` | a miss or a defence | 1/1/0 | 0 | 0 (`whiff` on a slam or kick: **1**) | A huge miss is a crowd "ooh" |
| `big` | a heavy strike lands | 6 | 1 | **2** | The crowd and the caller jump on a big shot |
| `combo` | 2 or more landed in one flurry | 5/6 | 1 | 1 for two, **2** for three or more | |
| `hurt` | a fighter is wobbled | 6 | 1 | **2** | "Hurt" is the most exciting word in fight commentary short of a knockdown |
| `control` | momentum crosses `controlAt` (the takeover) | 4 | 0 | **2** first time per fighter, **1** when repeated | The owner's headline request: a takeover must sound different |
| `clinch`, `clinch.long` | holding | 2 | 0 | 0 / **1** | `clinch.long` is the crowd booing, and a joke |
| `taunt` | showboating | 3 | 0 | **1** | Theatre |
| `stats` | the strike count | 2 | 0 | 0 | |
| `tenSecs` | 10 s left in round one or two | 3 | 0 | **1** | |
| `down` | a knockdown | 9 | 3 | 3 | Peak |
| `up` | beats the count | 8 | 2 | 2 | Relief and drama |
| `roundEnd.kd` / `big` | the bell, after a knockdown or a big round | 8.5 | 2 | **1** | A recap at the bell is a breath out |
| `roundEnd.edge` / `even` | the bell, a close round | 8.5 | 2 | **0** | |
| `rest.replay` | a long break: over the replay of the round's best moment (the analyst) | 7 | - | **1** | A look back, not the moment itself |
| `rest.out` | a long break: 3.7 s before the next bell | 6 | - | **1** | The room wakes up again |
| `ko` | the finishing knockdown | 10 | 3 | 3 | |
| `winner` | the count of ten | 10 | 3 | 3 | The loudest line of the show |
| `replay` | +3.6 s, the replay | 5 | 1 | 1 | |
| `verdict.war` / `.comeback` | +6.4 s | 7 | 2 | 2 | |
| `verdict.dominant` / `verdict` | +6.4 s | 7 | 2 | **1** | |
| `pick.ahead` / `behind` / `level` | the viewer's pick, mid-fight | (weavePick) | 1 | 1 | |
| `pick.won` / `lost` | after the result | (weavePick) | 1 | **2** / **0** | |

Chog Fight v3 (script v5) adds, in `COMMENTARY.intensity.fightNight`:

| Pool | Fires when | Priority | Tier | Why |
|---|---|---|---|---|
| `takedown` | a takedown or throw lands (at the slam) | 7 | 1 / 2 / 2 by round (`takedown:big`, a suplex or slam: 2) | A slam is a takeover moment |
| `takedown.cover` / `flying.cover` | the move goes straight into a cover | 7 | 2 | The move and the cover in one breath |
| `stuffed` | a shot is sprawled on | 3 | 1 | The defence's moment, not a peak |
| `ground` | ground-and-pound starts | 5 | 1 | |
| `flying` / `flying.miss` | a flying move lands / misses | 7 / 4 | 2 / 1 | The wipeout is a crowd "ooh" |
| `cover` | the referee drops for a count (after ground-and-pound) | 6.5 | 2 | Building; never tells a kick-out from the three; ahead of a `hurt` off the pounding |
| `nearFall` / `nearFall.one` | the kick-out at two / at one | 8 | 3 / 2 | Two is the closest thing to a finish |
| `pin` | the third slap | 10 | 3 | The finish |
| `winner.pin` | 2.3 s after the hold | 10 | 3 | The result |
| `distance` | a decision's final bell | 9 | 2 | |
| `judges`, `scorecard` | the cards come out, cards one and two | 8 / 9 | 1 | Read flat: the room is holding its breath |
| `scorecard.last` | the third card | 9 | 2 | |
| `suspense` / `.split` | before the raise | 9 | 2 | The held breath (the sound: a drum roll, the crowd hushed) |
| `raise` / `.split` | the hand raise | 10 | 3 | The loudest line of a decision |

Fight context modifiers:

- Round three: `big`, `combo` and `hurt` go up one step, and `control` stays at 2. Late drama
  should rise. (v3: the third round by number, never a fight's last round fought.)
- After any knockdown in the fight, the next `control` by the fighter who scored it is 2 even
  if repeated. It reads as "smells the finish".
- A second knockdown in the same round (NEW `down.again`) is 3. After the first knockdown, `up`
  for the same fighter is 2.
- Before `roundStart[0]` nothing is above 2.

## Moncock Fight (same engine, the boxing booth)

Moncock uses the Chog table with these changes. The boxing booth's restraint is the point: the
caller sounds measured until something real happens, so the peaks land harder.

| Pool | Wanted | Why |
|---|---|---|
| `intro` | 1 | A boxing broadcast opens on facts, not hype |
| `intro.fav` | 1 | |
| `round.first` / `mid` / `last` | 1 / 1 / 2 | "Final round" is the only bell with weight |
| `big` | 1 (2 in round three or when it leads to `hurt`) | Analysts rate big shots, they don't scream at them |
| `combo` | 1 (2 for four or more) | |
| `control` | 1 (2 the first time in round three) | Ring generalship is analysis |
| `hurt` | 2 | "Hurt" still lifts the voice |
| `taunt` | 1 | Crowing is a moment; the scene plays the crow |
| `down`, `ko`, `winner` | 3 | Same peaks as Chog |
| `up` | 2 | |
| `roundEnd.*` | 0 (`roundEnd.kd` 1) | The cards are read calmly |
| `rest.replay`, `rest.out` | 0 | A long break: the analyst over the replay, then the corners clearing |
| `verdict*` | 1 | |
| NEW `card`, `card.level` | 0 | The scorecard read at the bell |
| NEW `jab`, `body`, `rail`, `accuracy` | 0 | Technical colour |
| NEW `count` | 2 | The count as tension |
| NEW `down.again` | 3 | |

## Chog walk-out (`walkout.ts`)

| Pool | Fires when | Priority | Now | Wanted | Why |
|---|---|---|---|---|---|
| `open` | lights out, t = 0 | 7 | 2 | 2 | The arena goes dark |
| `red` | the red corner walks | 9 | 3 | **2** | Save 3 for the fight. A ring walk is hype, not climax |
| `fav` / `dog` (billing) | +0.9 s into the aisle | 5 | 1 | 1 | |
| `even` | billing when level | 4 | 0 | **1** | |
| `blue` | the blue corner walks | 9 | 3 | **2** | |
| `tape`, `tapeEven` | lights up | 8 | 2 | 2 | |
| `pick` | the viewer's fighter climbs in | 3 | 0 | **1** | |
| NEW `form` | billing alternative with a streak | (5) | — | 1 | |

## The two-person booth (v0.6): energy and the analyst's heat

Every call now also carries `energy` (booth.ts `energyOf`), the three-step cue the voice build
uses with `voice` and `speaker`:

| Energy | Play-by-play | Analyst |
|---|---|---|
| `peak` | tier 3, and a takeover (`control` at tier 2) | never |
| `build` | tier 2 | tier 2 or 3 |
| `calm` | tier 0 or 1 | tier 0 or 1 |

Peaks therefore come only from the big moments: a knockdown, the KO and the count, a pin and a
kick-out at two, the hand raise, a top-rope landing, a takeover; in the Derby a late lead change,
a level straight, the last strides, the photo and the result. The booth test checks that no
other pool reaches peak, that the analyst is never at peak and that the analyst leaves 800 ms
(`clearMs`) of silence before one.

The analyst's pools sit low: most are 0 or 1 (a reaction is the read after the moment, not the
moment), so a big moment is the play-by-play at peak followed by the analyst at calm or build.

| Pool | Chog | Moncock | Derby | Woven after |
|---|---|---|---|---|
| `throw` (the play-by-play asks) | 0 | 0 | 0 | a lull or a round's bell, before the answer |
| `colour.read`, `colour.read.level` | 0 | 0 | 0 | the `throw` |
| `colour.lull` | 0 | 0 | 0 | a long silence (the Derby's: before the final turn, true at any margin) |
| `colour.spec*` | 0 | 0 | | a long silence, when a fighter has a specialty |
| `colour.big`, `colour.combo`, `colour.control` | 1 | 0 | | the big shot, combination, takeover |
| `colour.hurt`, `colour.up` | 2 | 1 | | a fighter hurt, a fighter rising |
| `colour.takedown`, `colour.stuffed` | 1 / 0 | | | |
| `colour.flying`, `colour.wipeout`, `colour.nearFall.one` | 1 | | | after the move's quiet window |
| `colour.top`, `colour.nearFall` | 2 | | | |
| `colour.round.kd`, `.edge`, `.even` | 0 | 0 | | each round's bell (always when there is room) |
| `colour.taunt` | 1 | 0 | | a taunt |
| `colour.land`, `colour.defence`, `colour.clock` | 0 / 0 / 1 | 0 | | fillers, only when the analyst is owed a turn |
| `colour.early`, `colour.gap`, `colour.fade` | | | 0 | the Derby's calls, before the final turn only |
| `colour.lead*`, `colour.move`, `colour.surge` | | | 1 | a lead change, a run, a late run |
| `colour.walk`, `colour.spec*` (ring walk) | 1 | | | the billing slot |
| `boost` (boost.ts) | 2 | 1 | | a backer's power boost |
| `colour.gasp` (v0.7.5) | 1 | 1 | 1 | straight after a big moment, 0 to 160 ms |
| `colour.cut` (v0.7.5) | 0 | 0 | 0 | a thought the next call cuts off; always ends in "…" |
| `colour.resume` (v0.7.5) | 1 | 0 | 1 | sometimes, after that call |
| `colour.back.*` (v0.7.5) | 0 | 0 | 0 | a lull: a call really said earlier in this show |
| `flying.climb` (play-by-play) | 2 | | | a move with `top`, before contact |
| `flying.top`, `flying.top.cover` | 3 | | | the landing |
| `flying.top.miss` | 2 | | | |

The exact numbers are `config.ts` `COMMENTARY.intensity` (`fightNight`, `boxing`, `race`,
`walkout`).

## Delivery intent per tier

The voice engineer has built this in `src/games/arena/ui/delivery.ts`: one tone map per booth,
and four tiers each with rate, pitch, volume, beats, pre-beat, crowd lift or duck, and sting.
Tune the numbers there. The intent behind them, from the research:

| Tier | Pace | Pitch | Loudness | Phrasing and pauses | Crowd |
|---|---|---|---|---|---|
| 0 steady | conversational, the booth's base rate | base, falling at sentence ends | a little under full | full sentences, ordinary commas | low, ducked under the voice |
| 1 lifted | slightly quicker | about +2 semitones | near full | shorter sentences, firmer stress on names | edges up |
| 2 surge | quick | about +4 to 5 semitones, level or rising ends | full | said in beats split at `!` `?` `…`, short gaps, names stressed | rises, a swell |
| 3 peak | fastest | highest, about +7 to 9 semitones (race callers reach 7.5 to 15 by the line), narrow range | full | short bursts with breaths; a held beat before the payoff ("And here comes… {a}!"), then the payoff hit hardest | roars, with a sting on the big beat |
| after the peak | back to tier 0 or 1 at once | sudden drop to a low falling contour | softer | one or two calm sentences | stays up, then fades |

Notes for tuning:

- **The impression of speed comes from shorter phrases and more pauses, not from a faster
  syllable rate.** Trouvain and Barry found the global syllable rate barely changes over a race.
  So raise pitch and loudness and shorten the phrases; keep rate increases modest. Chrome's
  network voices often ignore pitch, so rate still has to separate the tiers, and `delivery.ts`
  does that.
- **"…" in a line is a held beat** of about 350 to 500 ms, said as the "build". The words after it
  are the "punch", one tier hotter and reset to a high pitch. Callers reset pitch upward at each
  race stage: the bell, the turn, the straight (Trouvain and Barry's "stage-oriented resets").
- **Lay out.** At a knockdown or the line, a beat of crowd with no voice lands harder than a
  sentence. The scheduler's gaps already leave room. Don't fill them with filler lines.
- **Booth character:**
  - The race caller climbs steadily and gets fastest at the line.
  - Fight night is loud from the start and bursts at the peaks.
  - The boxing booth stays lowest and calmest at 0 and 1, then jumps clearly at 2 and 3. Its
    contrast between tiers should be the largest, not the smallest.

## Using the per-line `tier` in phrasebank.json

Each line carries the heat it was written for, and most pools contain lines one tier either
side of their target. Three ways to use the tiers, from simplest to best:

1. Ignore the per-line tier and use the pools as they are. Everything is within one tier of the
   target and passes the tests.
2. Deal by tier. When dealing a pool for a call of intensity `i`, prefer lines with `tier == i`,
   then `|tier - i| == 1`, before falling back to any line. This is one extra sort key in the
   dealer; the one-use-per-show rule and the seeded shuffle stay as they are.
3. Split hot pools into sub-pools in the engine's idiom: `lead.late`, NEW `surge.home`, NEW
   `control.still`, NEW `feel.early` / `feel.late`. The engine already chooses `.late`, `.wide`
   and `.level` by context. The `_newPools` block in phrasebank.json lists the facts each one
   needs.
