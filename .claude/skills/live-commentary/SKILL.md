---
name: live-commentary
description: Use when writing, changing, reviewing or wiring commentary or the commentator's voice for the simp arena live games (Molandak Derby race calls, Chog Fight fight-night calls and ring walks, Moncock Fight boxing calls). Covers the tone of each booth, the 0-3 intensity model and what triggers each tier, line-writing and anti-repetition rules, the hard rules the commentary tests enforce, and how to add a line or a pool. The ready-to-use lines are in references/phrasebank.json.
---

# Live commentary for the simp arena

The arena's three live games are seeded shows that everyone watches at once. Each show gets a
timeline of lines (`src/games/arena/commentary/`). The DOM ticker shows it and the browser voice
speaks it (`ui/Commentary.tsx`, `ui/speech.ts`). Since v0.6 every show is called by two people, a
play-by-play voice and an analyst (see "The two-person booth" below). This skill covers what the
lines say, who says them, how hot each line is, and how to keep the commentary human.

The goal: a viewer should hear the difference between ordinary play and a takeover with their
eyes shut. Normal play sounds steady and informative. A takeover lifts the voice. The finish,
the photo, the knockdown and the knockout sound like the biggest moments of the show.

## Files

- `references/phrasebank.json`: the lines, one list per engine pool, each line `{text, tier}`.
  The pool keys and placeholders of `molandak-race`, `chog-fight`, `chog-walkout` and
  `moncock-fight` match the engine exactly. The engine's copies, grouped by tier, are
  `src/games/arena/commentary/raceLines.ts` (`RACE_BANK`), `fightLines.ts` (`FIGHT_BANK`, Chog),
  `boxingLines.ts` (`BOXING_BANK`, Moncock) and `walkoutLines.ts` (`WALKOUT_BANK`): each pool is
  `{ 0: [...], 1: [...], 2: [...], 3: [...] }`, and `tiered()` turns a bank into the
  `*_LINES` pools and the `*_TIERS` lookup the dealer uses. Other keys:
  - `_newPools`: pools beyond the original engine, each with the facts it `needs` and when it
    `fires`. All are wired now (`photo.named` is merged into `photo`, `straight.three` into
    `straight`) except Moncock's `body`, `rail` (no target or position facts in the script) and
    `decision` (every fight ends by knockout), and the walk-out's `form`.
  - `_shots`: blow vocabulary. Moncock's set is `BOXING_SHOTS` / `BOXING_KIND_WORD`
    (boxingLines.ts); Chog's `SHOTS` has the extras added.
  - Left out of the engine's Moncock pools: "Down goes {b}!" and "Down goes {b}! {Shot} from
    {a}!" (they echo a famous call), and the accuracy line "{a} is throwing less but landing
    {pa}." (the slot doesn't check who throws less).
- `references/intensity-map.md`: every event, the tier the engine gives it today and the tier it
  should have, with context modifiers. It also gives the delivery intent per tier (pace, pitch,
  loudness, pauses, crowd) for whoever tunes `speech.ts`.
- `references/race-calling.md`: the Derby booth (horse-race calling).
- `references/fight-night.md`: the Chog booth (UFC and WWE big-event energy) and the ring walks.
- `references/boxing.md`: the Moncock booth (a professional boxing broadcast).
- `src/games/arena/commentary/booth.ts`: the two-person booth (who says each line, the analyst
  woven into the silences, the energy). `boost.ts`: the analyst's line for a backer's power boost.
  The crews, the voice tables and the timings: `config.ts` `COMMENTARY.booth`.

## The three booths at a glance

| | Molandak Derby | Chog Fight | Moncock Fight |
|---|---|---|---|
| Booth | Rory Quinlan calls the race (racecourse English); Fiona Hart, the form analyst, now and then | Dutch Malone, fight-night play-by-play, larger than life; Kat Reyes, former fighter turned analyst | Graham Ashby, measured boxing play-by-play; Leon Okafor, former boxer turned analyst, deeper and drier |
| Says | who leads, by how much, who's coming, who's fading | the spectacle, momentum, the crowd, the knockout | the jab, range, who controls the pit, clean work, the cards, the count |
| Rhythm | Full sentences early, then shorter and shorter. Names repeated in the straight | Bursts and exclamations, rhetorical questions ("Who saw that coming?") | Complete, calm sentences, mostly full stops. Rises only on big shots and knockdowns |
| Peak | the last strides, the photo, the result | knockdowns, the KO, the ten count | knockdowns, the KO, the ten count (rarer, so it lands harder) |
| Flavour | tiny feet and little legs (once a race at most) | arena, fireworks, pure theatre, the storm | the pit, the sand, the back room, crowing (the scene plays a crow on a taunt) |

Moncock must never sound like Chog. If a Moncock line would work at fight night, it's in the
wrong booth. Moncock says "That's ring generalship from {a}." Chog says "{a} owns this ring right
now!"

## The two-person booth (v0.6)

Every call carries `voice` (`"pbp"`, the play-by-play, or `"colour"`, the analyst), `speaker`
(the full name) and `energy` (`"calm" | "build" | "peak"`), besides its `intensity`. The people
are invented (no real commentators), in `config.ts` `COMMENTARY.booth.crew`, each with a gender
and a description of the voice wanted for the voice build:

| Booth | Play-by-play | Analyst |
|---|---|---|
| Chog Fight (and the ring walks) | Dutch Malone, male | Kat Reyes, female |
| Moncock Fight | Graham Ashby, male | Leon Okafor, male (a different, deeper voice) |
| Molandak Derby | Rory Quinlan, male | Fiona Hart, female (now and then) |

**Who says what.** The play-by-play calls the action: every blow, takedown, knockdown, count, the
clock, the finish, the result. The analyst gives the why: the read, the momentum, the technique,
a fighter's specialty, the crowd, the stats, the cards, the verdict. `COMMENTARY.booth.voices`
lists each booth's analyst pools (`colour`) and the observation pools either may say (`swing`:
the feel-out, the stats, a clinch, a round's summary, a taunt). The analyst never calls a blow, a
takedown or the clock (a test checks it).

**How the analyst gets in (booth.ts `twoHanded`).** The play-by-play lines are scheduled exactly
as before; then the analyst is woven into the silences, never moving a line:
- a reaction to the call just made (`fight.ts` / `race.ts` `REACT`: after a big shot, a
  combination, a takeover, a fighter hurt or rising, a takedown, a flying move, a kick-out, each
  round's bell; in the Derby after the early pace, a lead change, a run, the leader going clear, a
  late run, a fade), at `reactShare`, no sooner than `reactGapMs` after the analyst last spoke;
- a word in a lull (`colour.lull`, a fighter's specialty `colour.spec*`, or the read);
- a hand-over: the play-by-play asks (`throw`: "Kat, who's got the edge so far?") and the analyst
  answers (`colour.read` / `colour.read.level`, or the analyst's own card or stats line);
- a round's bell is always the analyst's when there's room;
- fillers (`colour.land`, `colour.defence`, `colour.clock`: "Nice shot.", "Good defence.",
  "Finish strong!") only when the play-by-play has run `dueRun` lines without the analyst.

The analyst never speaks inside a quiet window (a knockdown and its count, a cover and its count,
the climb to the top rope, the finish; the Derby from the final turn), always leaves `clearMs` of
silence before a surge or a peak, and is never at peak. Runs of one voice are held to a target
(`maxRun`, peaks and climbs not counted) by giving a swing line to the other voice; a dense
stretch can run a little over (the booth test bounds it).

**Energy** (booth.ts `energyOf`): peak only for the big moments (every tier 3: knockdowns, the KO
and the count, the pin, a kick-out at two, the hand raise, a top-rope landing, the photo and the
finish, a lead change in the straight; and a takeover: a play-by-play `control` call at tier 2),
build for tier 2, calm for 0 and 1. The analyst at tier 2 or 3 is build.

**Writing analyst lines.** Shorter and conversational: contractions, half-sentences ("Dead
even.", "Not today.", "Textbook!"), the partner by name now and then ({pbp} in the analyst's
lines, {col} in the hand-overs and on the opening bell). Short lines matter: the silences between
calls are often only a second or two, and a short reaction is what fits. Never echo the
play-by-play's line or open the same way as the line it answers (a test checks it). Placeholders:
`{pbp}` / `{col}` the booth's first names, `{spec}` a fighter's specialty word ("striker",
"high-flyer"); a `colour.spec*` line always names `{a}`.

### The natural rhythm (v0.7.5)

- **Spacing** is drawn per line from `COMMENTARY.rhythm`: quick after big calls, long in lulls, a
  beat of crowd after a peak. Never fill a silence just because it's there.
- **`colour.gasp`**: one to four words, straight after a big moment ("Ohh, that's nasty!").
- **`colour.cut`**: a real thought broken off mid-sentence, ending in "…" ("If I'm Rocket, I'm
  thinking…"). The next call lands on it. Never start one that gives away what happens next.
- **`colour.resume`**: the analyst after being cut off ("Well. That was my point.").
- **`colour.back.*`**: a callback to a moment that was called earlier in this show. Each pool's
  `fires` note says which fact it may use; add nothing the engine didn't check.
- **Consecutive live rounds** deal each pool from the next of four hands, so a pool needs lines in
  fours: 12 lines give three per round, 8 give two.
- **Lines that can go stale** ("Nothing yet.", "The first clean shot…", "still leads") don't belong
  in a pool that can fire late in a show.
- After editing the bank, read whole shows, not lines: print a few seeds of each game with the time,
  the gap, the speaker and the text.

## The intensity model (0 to 3)

`Call.intensity` (core.ts) drives the delivery. Every draft in race.ts, fight.ts and walkout.ts
sets it at the moment the line is said, from the tables in `config.ts` `COMMENTARY.intensity`
(one per booth: `race`, `fightNight`, `boxing`, `walkout`; these are the "wanted" column of
`references/intensity-map.md`). A table entry is one tier, or three by phase (a race: first lap,
running, from the final turn; a fight: round one, two, three). Keys with a colon are contexts
the engine adds (`gap:wide`, `nearLine:wide`, `combo:big`, `combo:huge`, `control:kd`,
`control:again`, `whiff:big`, `slip:big`, `round.mid:kd`); a missing key falls back to its pool,
then its parent pool. `intensityOf(priority)` is only the fallback for a slot that sets nothing
(none of the engine's do). In short:

- **0, steady.** The running order, the feel-out, landed shots, slips, clinches, stats and close
  round summaries.
- **1, lifted.** Something is building: a pass, a chaser closing, a leader going clear, a bunch at
  the top, lap markers, combinations of two, a taunt, ten seconds left, the replay.
- **2, surge.** A takeover or a big move: a lead change, a duel, a run from the back, the bell
  lap, the final turn, the straight, a late surge, a big shot, a combination of three or more,
  `control`, `hurt`, getting up from a knockdown, the ring walks.
- **3, peak.** The decisive seconds: a late lead change in the straight, a level finish, the last
  strides, the photo, the result, a knockdown, the KO, the ten count.

Context moves a tier: later in the show goes up one step (after the final turn, in round
three), level gaps go up, runaway margins come down one step, and the line after a result drops
at least two tiers. Don't leave a show at 3: a race peaks only in its last ~4 s, and a fight
peaks only on knockdowns and the finish.

The `tier` on each phrasebank line is the heat it was written for, and the dealer uses it
(core.ts `dealer`): a moment is dealt the first line, in the show's shuffled deck order, written
for its own tier; when fewer than `COMMENTARY.intensity.minTierLines` (3) lines of that tier are
left that fit, the tiers either side join in, then the next, and so on. It never refuses while a
line fits. So in a mixed pool, lines far from every moment's tier are rarely heard (in a real
show about 90% of lines are dealt at their own tier and none two tiers off;
`commentary-tone.test.ts` checks it). For context heat, use sub-pools in the engine's idiom
(`.late`, `.wide`, `.level`), the NEW ones (`surge.home`, `control.still`, `feel.late`), or a
context key in the table.

## Writing a line

1. **Fit the tier.**
   - Steady lines: about 12 words or fewer, informative, usually ending in a full stop (a
     reaction opener such as "Blocked!" or "Whoosh!" is fine).
   - Lifted lines: 11 or fewer. A full stop or an exclamation mark.
   - Surge lines: 10 or fewer in total, no burst over about 8 words, exclamation marks.
   - Peak lines: two or three bursts of two to five words ("{a}! Just {gap}! Here's the line!").

   A burst is the text between punctuation marks. The voice pauses at `,` `.` `!` `?` `…`.
2. **Name, verb, fact, but not every time.** "{a} kicks on, {gap} to the good." Use concrete verbs:
   hits the front, collars, reels in, cracks, uncorks, sits down on, slips. Avoid "is doing well".
   Open a good share of each pool some other way: a reaction ("Oh, that hurt!", "Whoosh!",
   "Blocked!"), the moment ("Rubber legs!", "Into {place} goes {a}!"), or the crowd ("Listen to
   this crowd!", "The pit is up!"). A pool where every line starts with `{a}` reads like a feed.
3. **Build anticipation in two beats** with an ellipsis: "And here comes… {a}!" or "The print is
   in… {a}, by {gap}!" The first beat stays at the current heat, then a held pause, then the
   payoff one tier hotter. Use this for reveals only, at most once or twice a show.
4. **Repeat a name only at the climax.** "{a}! {a} goes to the front!" Callers repeat the
   leader's name more and more as a race closes (Trouvain and Barry 2000 counted the same horse
   named 6 to 15 times in a race).
5. **No filler.** Never "What an exciting moment" or "This is very exciting". Show the excitement
   with the fact and the verb. A little wit is welcome, about once a show, e.g. "{a} could have
   stopped for a snack! By {gap}!" or "Somebody tell them it's a fight, not a hug-a-thon!"
6. **Say numbers like a person, not a stat sheet.** Numbers reach the voice as words (v0.7.5). Never "Strikes landed: {a} {la}, {b} {lb}."
   Give the number a feeling around it: "Listen to this crowd! {La} landed for {a}, {lb} for
   {b}." or "What a performance from {a}! {La} to {lb}!" A line can't open with `{la}` (it
   fills in lower case; `{La}` is for that), and a `stats` line must stay true at any score: level (the slot names the
   busier one first, but they can be tied, so no "leads" or "out-landing") and lopsided (five to
   none airs too, so no "trading hard" or "busy hands" from both).
7. **Bring the crowd in, and talk to the room, never to the viewer.** One general call goes to
   everyone (ui/Commentary.tsx passes no pick): no "you", "your pick", "your bet" or "great
   call" outside the `pick*` pools (commentary-general.test). "The crowd erupts!", "The pit is
   on its feet!" are the room's voice.
8. **Read it aloud at the target pace.** If you stumble, the voice will too. Commas are breaths.
   Avoid lists of more than four names.
9. **Respect the time budget.** `speakMs` = 440 + 245 per word + 310 per extra sentence + 240 per
   comma + 250 per `…` (v0.7.5, fitted to 147 lines timed in Edge and Chrome), and two-word names ("Sugar Rush", "Crimson Crest") count twice. The
   scheduler reserves air for the pool's longest line that fits, so one long line in a
   high-priority pool squeezes everything after it. Known limits:

   | Pool | Budget |
   |---|---|
   | Walk-out `fav` / `dog` / `even` | 2.8 s or less |
   | Walk-out `red` / `blue` / `open` | about 2.2 s / 2.2 s / 2.7 s |
   | Fight `intro` | about 2.9 s with two two-word names (the bell is at 3.2 s) |
   | `roundEnd.*` | 3.2 s or less |
   | `verdict*` | 3.4 s or less |

   Also keep some short lines: several `ko` lines of 1.5 s or less (reduced motion), and a few
   short `photo` and `nearLine` lines.

## Anti-repetition

The engine already deals each pool from a per-show shuffled deck, uses a template at most once
per show, and keeps the same kind of call apart (`COMMENTARY.kindGapMs`). The writer's part:

- **Size the pool to how often it fires.** Frequent pools (`order`, `lead`, `surge`, `big`, `land`,
  `control`, `up`, `ko`, `winner`) need 10 to 14 lines. Rare ones need at least 6. The current
  test requires at least 8 for the frequent keys.
- **Vary the shape, not just the words.** Mix sentence openings in every pool:
  - the name ("{a} hits the front!");
  - the event ("Change at the top! {a}…");
  - a question ("Who saw that coming?");
  - an exclamation ("Bang! {Shot} from {a}!");
  - a stage marker ("Into the straight…").
- **Watch distinctive words.** "Collared", "uncorks" and "teeing off" may appear once in a game's
  bank. Generic words like "leads" and "lands" may repeat.
- **Keep each booth to its own words.** Don't move Chog lines into Moncock or Moncock lines into
  Chog.

## Hard rules (the commentary tests fail on these)

- **No winner before the official result.**
  - Race: before the line, no `wins|won|winning|winner|victor|victory`. That includes "winning
    post" and "won't", because `won't` matches `\bwon\b`.
  - Photo finish: the photo line comes first and the winner only at the judge's call. A `photo`
    line gets only `{x}` and `{y}`, the two in the photo in lane order (never `{a}`, so the call
    can't give the winner away); use no other name there.
  - Fight: no result words before the KO. Only "won that/the/this round" passes. The `ko` line
    must not call the result; `winner` comes at the count of ten.
  - Walk-out: none of `wins|won|winner|victory|knock(s|ed) out|ko`, and no outcome at all.
- **"Photo" only in `photo`, `result` and `photoQuick`.** Every `photo` line contains it. A
  non-photo race never says it.
- **Required placeholders.**
  - `line`, `line.wide`, `result` and `photoQuick` name `{a}` and the margin `{gap}`. Keep `{gap}`
    lower-case in `result` and `photoQuick`, because the photo test matches case-sensitively.
  - `placings` and `placings.two` name `{b}`.
  - `up` contains a lower-case `{count}`. `winner` names `{a}`.
  - Every race pick line names `{p}`.
- **Truth on air.**
  - Name a runner as leading ("{x} leads / in front / still leads") only when that placeholder
    is the leader: `{a}` in the leader pools, `{b}` in `closing` and `fade`.
  - Never name a leader in `.level` pools, `pass`, `move` or `surge`.
  - In `gap` and `closing`, say lengths, nose, head, neck or "long way" only through `{gap}`, so no
    "neck and neck" there.
  - Pools without a `.wide` sub-pool (`early`, `lap`, `bell`, `nearLine`) may fire 15 lengths
    clear, so don't claim closeness there.
  - `stats` gets `{a}` even when the two are level, so keep it neutral.
- **Match races.** Pools that fire with two runners include `lead`, `gap`, `surge`, `fade`, `lap`,
  `bell`, `turn`, `straight`, `nearLine` and `photo`. They never say third, first four, the rear,
  back marker, through the field or all three. Avoid "the field", "the pack" and "the rest"
  there too.
- **Characters.** Only letters, digits, spaces and `, . ! ? ' ’ : … -`. No em dash, semicolon,
  quotes or brackets. Start with a capital (use `{Gap}`, `{Shot}`, `{N}` at the start). End with
  `. ! ? …`. Stay at 100 characters or fewer when filled with the longest names.
- **Roster words.** Never use a roster name as an ordinary word. Words of four or more letters
  match as prefixes, so these are out: drift(ing), bolt(ed), rocket, rush(ing), tumble(s),
  thunder(ous), iron, brick, spike, crest, dawn, spur(t), plume, talon, quill(s), ember(s), gale,
  comet, caller, sugar, velvet, midnight, dusk, cinder, moss, nova, sable, wren, baron, saber,
  crimson, paw, zen. So no "iron chin", no "spurt", no "thundering home", no "velvet room". The
  rule covers every game's roster, Moncock and the walk-out too.
- **The creatures have no gender.**
  - Never he, his, him, she, her or hers.
  - Use names, "the favourite", "the underdog", "the red corner", "the leader".
  - Avoid singular "their": prefer "{a} is all alone in front" to "out on their own".
  - There are no jockeys, riders or whips. Molandaks run themselves.
- **Never** the words bot, AI, CPU, computer or robot.
- **The booth.** No line outside the `pick*` pools talks to the viewer (the validator checks the
  VIEWER words in every other pool). "Top rope", "up top", "off the top" and "climbs the corner" only in
  the top-rope pools (`flying.climb`, `flying.top*`, `colour.top`), and every line there says one
  of them (a move with `top`, Chog v6). Nobody says their own name: `{pbp}` only in the analyst's
  lines, `{col}` only in the play-by-play's. A `colour.spec*` line names `{a}`. The Derby's
  `colour.lull` fires at any margin and on any lap, so it says nothing about how close the race is
  or how far there is to go (no "still to play for", "plenty", "close", "early").
- **Family friendly.** No blood, killing or injury talk ("smells blood" becomes "senses it").
- **No trademarked or signature catchphrases, and no real commentator names in lines.** That
  rules out ring-announcer and octagon-announcer signature lines, "Let's get it on", "Showtime",
  famous race calls word for word, and wrestling announcers' signature lines.
- **Walk-out billing.**
  - Any "favourite", "favoured" or "money is on" names the favourite.
  - Any "underdog" or "outsider" names the underdog.
  - `even` and `tapeEven` lines never bill either side.
  - The walk-out uses only facts that are public while betting is open.

## Adding a line or a pool

1. Find the pool in `raceLines.ts`, `fightLines.ts` (Chog), `boxingLines.ts` (Moncock) or
   `walkoutLines.ts` (all in `src/games/arena/commentary/`). Check where it is added in
   `race.ts`, `fight.ts` or `walkout.ts` to see when it fires, its priority, its heat key, and
   exactly which placeholders its draft passes. A line that names a missing placeholder is
   silently never dealt, and so is one over `COMMENTARY.maxChars` (100) once filled.
2. Write the line to its tier and put it in that tier's list of the pool (`0:`, `1:`, `2:`,
   `3:`). A line in a tier no moment of the pool asks for is rarely heard (see the dealer above).
   Check it against the hard rules. Add it to `references/phrasebank.json` too, with the same
   tier, so the bank stays the source of truth.
3. For a new pool, add the slot in race.ts or fight.ts, give the draft
   `intensity: heat("<pool or pool:context>", …)`, add the pool's tier to its booth's table in
   `config.ts` `COMMENTARY.intensity` (the tone test fails on a pool without one), give it at
   least 6 lines (10 or more if it fires often; the test requires 5), and add the facts it needs
   to the draft's `vars`. Read facts only up to the moment of the line; for example, a fight's
   story must never be read. Document it in `intensity-map.md`.
4. Run `npm test`. `src/games/arena/__tests__/commentary.test.ts` and
   `commentary-walkout.test.ts` enforce the hard rules over hundreds of seeded shows (Moncock's
   too: only boxing lines, no ring walk, no "Down goes"); `commentary-tone.test.ts` checks the
   heat (steady running, hot takeovers, peaks at the finish), per-tier dealing and variety over
   50 shows. Then listen to a few shows: normal play should sound normal, and takeovers should
   sound different.

### Editing the phrase bank itself

`scripts/bank.txt` is the editable source of `references/phrasebank.json`. Its format is:

- `== game` starts a game;
- `-- pool | needs: … | fires: …` starts a pool;
- `<tier> <text>` is a line.

Rebuild and validate it from the skill folder. The validator checks every hard rule above, plus
time budgets and roster words:

    cd .claude/skills/live-commentary/scripts
    python -I build_bank.py bank.txt ../references/phrasebank.json     # add -w for style warnings

To run the project's own commentary tests with the bank's lines swapped into the engine, from
the repo root (src/ is not modified):

    BANK_JSON=.claude/skills/live-commentary/references/phrasebank.json BANK_FIGHT=chog-fight \
      node --import ./scripts/test-hooks.mjs --test .claude/skills/live-commentary/scripts/swap.test.mjs

`BANK_FIGHT=moncock-fight` runs the Moncock bank and its shot words on the fight engine. Before
the wiring the bank passed all 21 tests for both. Since the engine now deals the `_newPools`
(which the swap leaves out) and has more tests, 6 of its 27 fail under the swap (the finish
tests, which need `line.fromBack`, `line.outsider` and the other wired pools): see "How Moncock
is wired" below.

In PowerShell, set the variables first:

    $env:BANK_JSON = '.claude/skills/live-commentary/references/phrasebank.json'; $env:BANK_FIGHT = 'chog-fight'
    node --import ./scripts/test-hooks.mjs --test .claude/skills/live-commentary/scripts/swap.test.mjs

### Adding an analyst pool

Write it in the `TWO-PERSON BOOTH` block of `bank.txt` under `== _new/<game>` as
`-- colour.<name> | needs: a, b, pbp | fires: ...` (gen-pools adds every `throw`, `colour.*` and
`boost` pool to the game's line file), give it a heat in `config.ts` (most analyst lines are 0 or
1), and say when it's woven: a `REACT` (or `FILLER`) entry in `fight.ts` / `race.ts` mapping the
call it answers to it, or a branch of the `lull`. The booth test (`commentary-booth.test.ts`)
covers the rest.

## How Moncock is wired

Moncock Fight has commentary, on the same fight engine as Chog in its own booth:

- `index.ts` lists it in `COMMENTARY_GAMES`; `callsFor("moncock-fight", …)` calls
  `fightCalls(script, lineup, { booth: "boxing" })`. Without a booth, `fightCalls` picks one from
  `lineup.game`.
- `fight.ts` `BOOTHS` holds each booth's lines, tiers, shot words and heat table:
  `fightNight` (fightLines.ts) and `boxing` (boxingLines.ts, `BOXING_SHOTS`, KIND_WORD `slam` is
  "overhand"). No Chog line is ever dealt in the boxing booth and the other way round.
- The boxing booth's own moments: the betting read early in round one (`intro.fav`, as there's no
  ring walk), the referee's `count` over a knockdown (before the rising), the booth's `card` early
  in rounds two and three (built from its own round calls; `roundEnd.even` is nobody's round),
  the `jab` (a fighter's third landed jab of a round) and `accuracy` (in place of a `stats` line
  now and then). `count` and `jab` are rare: a knockdown's count is mostly filled by the
  knockdown and the rising, and this engine lands few jabs.
- Ring walks stay Chog's (`walkoutCalls`, and `ui/Commentary.tsx` only calls them for Chog).
- The tests: "the Moncock Fight call (the boxing booth)" in `commentary.test.ts`.

`scripts/swap.test.mjs` predates this: it swaps a bank into `RACE_LINES` / `FIGHT_LINES` /
`WALKOUT_LINES` only (not `BOXING_LINES`), and the base pools it swaps in lack the wired
`_newPools`, so treat its results as a check of the bank's wording, not of the engine.

## Sources

- J. Trouvain and W. J. Barry, *The prosody of excitement in horse race commentaries* (ISCA
  workshop on speech and emotion, 2000). From calm to a climax at the line:
  - Pitch rises (7.5 to 15.3 semitones from the start to the finish).
  - Loudness rises.
  - There are more, shorter pauses and more breaths.
  - Speech gets slightly less breathy.
  - After the line there is a sudden slow-down and decrescendo to a low falling tone.
  - Syllable rate barely changes: the feeling of speed comes from shorter phrases.
  https://www.coli.uni-saarland.de/~trouvain/trouvain_barry_2000.pdf
- Great British Racing, *Painting the picture: racehorse commentary*. Callers on accuracy first,
  calling the order, finding the pace of the race, and the right words for the occasion.
  https://www.greatbritishracing.com/features/painting-the-picture-racehorse-commentary/
- Victoria Racing Club, *How does Matt Hill remember 550 racehorses across Cup Week?* On
  preparing one-liners for the finish, and on the finish arriving too fast to use them.
  https://www.vrc.com.au/latest-news/matt-hill-just-how-does-he-remember-550-racehorses-across-cup-week/
- Wikipedia, *Race caller*: calling every runner, flagging sudden moves, callers' styles.
  https://en.wikipedia.org/wiki/Race_caller
- Wikipedia, *Boxing scoring*: the ten-point must system, 10-9, 10-10 and knockdown 10-8 rounds.
  https://en.wikipedia.org/wiki/Boxing_scoring
- Title Boxing, *How to score a boxing match*: clean punching, effective aggression, ring
  generalship and defence. https://www.titleboxing.com/blogs/news/how-to-score-a-boxing-match
- UFC.com, *Anik and Stann hone their craft in the booth*: the play-by-play and analyst split,
  and leaving silence around big moments rather than wall-to-wall talk.
  https://www.ufc.com/news/anik-and-stann-hone-their-craft-booth
- H. Williams, *A history of wrestling commentary*: play-by-play as the fans' voice, the colour
  voice, selling the impact of moves and the stakes, and the energy at key moments.
  https://www.harold-williams.com/2025/07/a-history-of-wrestling-commentary.html
