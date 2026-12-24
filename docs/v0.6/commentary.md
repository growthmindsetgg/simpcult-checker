# v0.6 commentary: the two-person booth

Every live game is now called by two people, a play-by-play voice and an analyst. Every call
carries who says it and how hot to say it, for the voice build. The call is still derived only
from the round's script and seed, so everyone hears the same call. A boost never changes it.

Code: `src/games/arena/commentary/booth.ts` (new), `boost.ts` (new), `config.ts`
(`COMMENTARY.booth`), `fight.ts`, `race.ts`, `walkout.ts`, `core.ts`, `index.ts`. Ticker:
`ui/Commentary.tsx` and `ui/commentary.module.css`. Lines: `.claude/skills/live-commentary/`
(`scripts/bank.txt` → `build_bank.py` → `references/phrasebank.json` → `gen-pools.mjs` →
`*Lines.ts`). Tests: `src/games/arena/__tests__/commentary-booth.test.ts`.

## The crews (invented names, no real commentators)

| Game | Play-by-play | Analyst |
|---|---|---|
| Chog Fight, and the ring walks | **Dutch Malone**, male. American, 35-45, big-event fight-night play-by-play: punchy, rising fast, roars on the big moments | **Kat Reyes**, female. American, 30-40, former fighter turned analyst: warm, quick, confident, laughs easily, never shouts over the call |
| Moncock Fight | **Graham Ashby**, male. British, 50-60, measured boxing play-by-play: low, even, precise; lifts only for knockdowns and the finish | **Leon Okafor**, male. British, 35-45, former boxer turned analyst: deeper and slower than Graham, technical, dry humour |
| Molandak Derby | **Rory Quinlan**, male. Irish or British, 40-55, racecourse caller: crisp, clipped, climbs in pitch and pace to the line | **Fiona Hart**, female. British, 35-50, form analyst: bright, conversational, knowing. Now and then only |

The voice descriptions are for choosing the voices. They are in `COMMENTARY.booth.crew`, and
`crewFor(game)` / `crewOf(booth)` return them.

## What each call carries

`Call` (core.ts) gained three fields. Every call from `callsFor` and `walkoutCalls` has them:

- `voice: "pbp" | "colour"`: the play-by-play or the analyst.
- `speaker`: the full name, e.g. "Kat Reyes". The ticker shows the first name.
- `energy: "calm" | "build" | "peak"`: the main delivery dial. `intensity` (0-3) stays the fine
  one.

Energy (booth.ts `energyOf`):

| Energy | Play-by-play | Analyst |
|---|---|---|
| peak | every tier 3 (knockdowns, the KO and the count, the pin, a kick-out at two, the hand raise, a top-rope landing; the photo, the finish, a late lead change), and a takeover (`control` at tier 2) | never |
| build | tier 2 | tier 2 or 3 |
| calm | tier 0 or 1 | tier 0 or 1 |

## Who says what

- **Play-by-play** calls the action: every blow, takedown, knockdown, count, the clock, the
  climb and the landing up top, the finish, the result.
- **The analyst** gives the why: reactions, the read, momentum, technique, specialties, the
  stats, the unofficial card (Moncock), the betting read (`intro.fav`), the replay, the verdict.
  In the ring walk Kat gives the billing.
- **Swing pools** (the feel-out, the stats, a long clinch, a round's summary, a taunt) may go to
  either voice. That's how runs of one voice are broken. The analyst never voices an action pool
  (a test checks it).

How the analyst gets in (booth.ts `twoHanded`, after the play-by-play is scheduled as before; no
play-by-play line moves):

1. **React** to the call just made (`REACT` in fight.ts and race.ts), at `reactShare`, no sooner
   than `reactGapMs` after the analyst last spoke.
2. **Round bell:** the analyst always reacts when there's room, and often a hand-over follows
   ("Kat, who's got the edge so far?" / "Too close to call.").
3. **Lull:** a specialty line (`colour.spec*`), a read pair, or `colour.lull`.
4. **Hand-over:** the play-by-play asks just before the analyst's own card or stats line.
5. **Fillers** ("Nice shot.", "Good defence.", "Finish strong!") only when the play-by-play has
   run `dueRun` lines without the analyst.

The analyst never speaks:

- inside a quiet window:
  - a knockdown through its count and the rising;
  - the KO onward;
  - the climb to the top through 300 ms after the landing;
  - a cover through the count (the whole rest of the fight for a pin at three);
  - the decision;
  - the Derby from the final turn;
- within `clearMs` before a peak;
- right after reacting to their own line.

Runs of one voice are held to the `maxRun` target (peaks and climbs not counted) by giving a
swing line to the other voice. It's a target, not a hard cap: a dense stretch with nothing to
give and no silence to speak in can run over. The booth test allows at most 3 over the target,
and at most 1% of runs over it (or 2 runs, whichever is more).

## The natural rhythm (v0.7.5)

The spaces between lines now depend on the moment, and are drawn from the round's seed, so
everyone still hears the same call. Settings: `COMMENTARY.rhythm`. Code: `core.ts` `schedule`,
`booth.ts` `weave`.

- **Air by moment.** Big calls follow on fast (160 to 420 ms), counts, covers and the scorecards keep
  their own beat (0 to 180 ms), ordinary action gets 380 to 1,150 ms, chat 900 to 2,700 ms. A call
  starts up to 220 ms after its moment, like a person reacting.
- **Big moments breathe.** The crowd gets 0.9 to 1.7 s after a peak before an ordinary line, and
  nobody starts small talk in the last 650 ms before the finish.
- **Reactions** (`colour.gasp`): "Ohh, that's nasty!", 0 to 160 ms after a big shot.
- **Unfinished thoughts** (`colour.cut`): the analyst starts one, the action cuts it off, and
  sometimes they pick it up again (`colour.resume`: "Well. That was my point."). At most one or two
  a show.
- **Callbacks** (`colour.back.*`): the analyst remembers a call that was really said earlier in the
  same show: "I still can't believe Blush kicked out earlier on."
- **No repeats.** No line twice in a show. Each live round deals every pool from the next of four
  hands (`slot`), so consecutive rounds use different lines.
- **Numbers as words** in every line.

Measured on 120 shows of each game as consecutive live rounds, both versions on the same
speaking-time estimate (refitted to 147 lines timed in Edge and Chrome):

| | Chog | Moncock | Derby | Ring walk |
|---|---|---|---|---|
| Mean silence between lines, before → after | 1.24 → 1.33 s | 1.33 → 1.47 s | 1.48 → 1.54 s | 2.20 → 2.23 s |
| Spread (standard deviation) | 0.90 → 1.06 s | 0.91 → 1.14 s | 0.88 → 0.99 s | 1.90 → 1.51 s |
| Shortest tenth / longest tenth | 0.36 / 2.57 → 0.22 / 2.92 s | 0.43 / 2.58 → 0.22 / 3.11 s | 0.51 / 2.74 → 0.26 / 2.91 s | 0.30 / 4.76 → 0.60 / 4.13 s |
| Share of the show with someone talking | 64 → 62% | 66 → 62% | 66 → 64% | 43 → 43% |
| Lines heard again within three rounds | 6.9 → 1.6% | 10.5 → 2.8% | 2.3 → 0.6% | 6.5 → 0% |

Given up for the extra air: the Derby's placings are read in 51% of races (they were in 68%), and
15% of Chog shows have a stats line (30% before). Knockdowns, counts, finishes and results air as
often as before.

## Configuration (`COMMENTARY.booth`)

| Key | Value | Meaning |
|---|---|---|
| `maxRun` | race pbp 16 / colour 1; fightNight 6 / 2; boxing 6 / 2; walkout 3 / 2 | target longest run of one voice (peaks not counted) |
| `dueRun` | race 5, fightNight 3, boxing 3, walkout 99 | after this many pbp lines the analyst takes the next silence with room |
| `clearMs` | 800 | silence before a peak, real time |
| `reactGapMs` | 5000 | gap after the last analyst line before a reaction, show clock |
| `lullGapMs` | 5500 | gap before a lull line or a hand-over |
| `lullRoomMs` | 3300 | silence a lull needs |
| `reactShare` | 0.62 | share of reactions taken |
| `throwShare` | 0.4 | share of lulls given to a hand-over pair |
| `handOverShare` | 0.6 | share of the analyst's card or stats lines that get a hand-over first |
| `takeoverPools` | `["control"]` | play-by-play pools that peak at tier 2 |
| `colourFirst` | feel, feel.early, feel.late, stats, clinch.long | swing pools the analyst says first |

fight.ts adds `SPEC_SHARE` 0.55 (lulls given to a specialty when a fighter has one). walkout.ts
adds `SPEC_SHARE` 0.5 (Kat's billing gives the specialty instead of fav/dog about half the
time). race.ts adds `READ_HOLD_MS` 3500 and `READ_CLEAR` 1.5. The heat of every new pool is in
`COMMENTARY.intensity` (`references/intensity-map.md`, "The two-person booth").

## New moments

- **Top rope (Chog v6, `top: true` only).** Dutch calls the climb before contact
  (`flying.climb`: "Going up top!", "Up top!", "{a} climbs the corner!"), when the beat has room for
  it. The landing is `flying.top`, `flying.top.cover` or `flying.top.miss`; a knockdown off the
  top says "{shot} off the top". The move names come from `TOP_MOVES` (elbow, crossbody, knee
  drop). Kat may add `colour.top` afterwards. Top-rope words are said only for a `top` move (the
  validator and a test check it). A round's opening line is kept short when a climb follows within
  8 s, so it doesn't talk over the climb (v6 only; nothing else changes). Measured over 300 v6
  fights at live pace, with 160 top moves:
  - the climb is called on 113;
  - 155 get a call at the move;
  - 149 say "top" (the other six are knockdowns or KOs whose line names no shot).

  At the reduced-motion pace (2.5x) there's no room for the climb, and 78 of 160 get a call.
- **Specialties.** `specialtiesFor(lineup, script)` reads the v6 script's `spec`, then an
  entrant's `specialty`, then `CHOG_SPECIALTY` by fighter id (arena config.ts), else none. With a
  specialty, Kat talks about it in lulls (`colour.spec.striker`, `.wrestler`, `.flyer`,
  `.brawler`, `.technician`) and in the ring walk. Without one, nothing changes and nothing breaks
  (Moncock, unknown ids).
- **Boost.** `boostCall(game, name, seed, { at?, lane? })` in `commentary/boost.ts` returns the
  analyst's line for a backer's power boost: 14 Chog lines and 13 Moncock lines, 12+ variants per
  name, deterministic per seed. It never says "you", and Moncock lines never say ring, canvas or
  arena. It returns `null` for the Derby, other games and an empty name. It's a
  `{kind: "boost", voice: "colour", speaker, energy, intensity, priority 2}` call, ready for the
  ticker and the voice.

## The ticker

`ui/Commentary.tsx` shows the speaker's first name before each line, in a small uppercase chip:
the booth's colour for the play-by-play, lavender for the analyst. Earlier lines show it in
bold. `data-voice` is set on each line. Checked on the dev server at desktop width and on the
375 px mobile preset: the ticker stays 104 px (110 px on mobile), and a peak line wraps to at
most two lines with the chip.

## Measured (60 shows each, after the final changes)

| | Calls a show | Analyst share of calls | Woven analyst lines a show | Peaks a show |
|---|---|---|---|---|
| Chog v6 | 24.6 | 0.23 | 3.3 | 3.6 |
| Chog v3 | 25.7 | 0.24 | 3.9 | 3.3 |
| Chog v2 | 30.8 | 0.25 | 3.8 | 4.4 |
| Moncock | 30.3 | 0.28 | 3.5 | 4.0 |
| Derby | 13.6 | 0.08 | 1.2 | 1.8 |

The analyst share includes the analyst's own pools (the intro read, the card, the stats, the
verdict). Runs over the `maxRun` target stay inside the booth test's limits.

In the Derby, Rory has the race. Fiona comes in on about 80% of races (162 of 200), before the final turn,
never twice running.

## Compatibility

The play-by-play schedule is unchanged. With the woven analyst lines and the new fields stripped
(and the bank built without the new `{col}` lines), the v2 fight calls (160 shows, both paces)
and the races (40) are byte-identical to the HEAD build. The ring walk differs by design (Kat's
billing and specialty lines). The `fight-v2-pins.test.ts` call digests were re-pinned for the
new fields and the woven lines. The cue and frame digests are unchanged.

## For the voice build

**Nothing audible changes until this is wired.** `speech.ts` and `delivery.ts` don't read
`voice`, `energy` or `speaker` yet (those files were out of scope here), so every line is still
spoken in one voice. `boostCall` has no caller yet either.

- **Choosing the voice:** read `call.voice` and `call.speaker`; `crewFor(game)` gives each
  person's gender and voice description. Moncock needs two clearly different male voices, Chog
  and the Derby a male and a female.
- **Delivery:** drive it from `call.energy`:
  - calm: conversational;
  - build: quicker and higher;
  - peak: the play-by-play's biggest moments.

  Then fine-tune by `intensity`. The analyst is never at peak.
- **Short reactions:** the analyst's short lines ("Textbook sprawl.", "Dead even.") should be
  said quickly and close to the call they answer.

## Not done here (other owners)

- **Wire `boostCall`** where a boost is shown (BoostPanel, useLiveArena or the ticker):
  - seed it from the boost's id, so every viewer hears the same line;
  - place it outside the quiet windows and peaks.
- **Wire the voice fields:** `speech.ts` and `delivery.ts` should pick the voice by
  `voice`/`speaker` and use `energy`.
- **Engine request (optional):** give top-rope beats 1.8 to 2.2 s from start to contact, so the
  climb call airs on more of them. It airs on about two-thirds today.
- **Phrasing:** older pools were not given a wholesale contraction pass; the new analyst pools
  use contractions.
