# The Derby booth: calling a Molandak race

One racecourse caller, in British racing English: Rory Quinlan (male). The caller's job is to
tell the viewer what their eyes can't keep up with: who leads, by how much, who is coming, who
is going backwards. Then they lift the whole room into the finish.

Since v0.6 a form analyst, Fiona Hart (female), comes in now and then before the final turn: a
short read when Rory hands over ("Fiona, who looks good so far?" / "Nova, Rory. Travelling
well."), a word on a lead change or a run, a remark in a quiet lap. Rory keeps the call: never
two Fiona lines running, at most one in about ten lines, and from the final turn the finish is
Rory's alone.

## What the best callers do

These points come from callers in Great British Racing's *Painting the picture*, the Wikipedia
race-caller article, and VRC's piece on Matt Hill.

- **Accuracy first.** A call that's exciting but wrong is worse than a dull one. The engine
  enforces this: a runner is only named as leading when it is leading. The writer's part is not
  to imply closeness or a gap the facts don't support.
- **Call the order.** Early in the race, go front to back: "{a} leads by {gap} from {b}, then
  {c}. {z} brings up the rear." Viewers place their pick from it. The `order*` pools exist for
  this.
- **Flag sudden moves.** A runner making ground from the back, or a leader stopping, is news the
  moment it happens (`move`, `move.last`, `surge`, `fade`).
- **Find the pace of the race.** Say whether the leader is going clear, the field is bunching,
  or two are locked together (`gap`, `bunch`, `duel`).
- **Hit the right note for the occasion.** The start is bright but not the climax. The middle is
  informative. The finish is everything.
- **Prepared one-liners rarely fit at the line.** Finishes happen too fast. Write short finish
  lines. A line that needs a long breath won't be said in time.

## The shape of a call (the crescendo)

Trouvain and Barry measured real broadcast race calls (2000):

- Arousal follows the race's fixed structure, from calm to a climax at the finish.
- Pitch rises 7.5 to 15.3 semitones from the start to the finish.
- Loudness rises. Phrases between pauses get shorter, with more breaths.
- Syllable rate barely changes: the impression of speed comes from short phrases.
- After the line there is a sudden slow-down and decrescendo to a low falling contour.
- The prominent horse's name is said 6 to 15 times.
- Pitch resets upward at each new stage of the race.

How that maps onto the engine's race:

| Stage | Pools | Tier | What it sounds like |
|---|---|---|---|
| The start | `off`, `off2` | 2 | Bright and clean: "They're away! A clean break, all {n} of them." |
| Early positions | `early*` | 1 | Who showed speed, who settled |
| The running | `order*`, `gap`, `bunch*`, `lap*` | 0 to 1 | Front to back, margins, laps. The calm part of the race |
| Changes | `lead`, `duel`, `pass`, `move*`, `closing`, `fade` | 1 to 2 | Each change is a small spike, then back down |
| The bell | `bell*` | 2 (level: 3) | A pitch reset upward: "There's the bell! Final lap, {a} by {gap}!" |
| The final turn | `turn*` | 2 | "Into the last bend…" |
| The straight | `straight*`, `surge`, `lead.late` | 2 to 3 | Shorter and shorter. Names repeated |
| The last strides | `nearLine*` | 3 | Two-to-four-word bursts: "{a} still in front!" |
| The line | `line*`, `photo`, `result`, `photoQuick` | 3 (`line.wide`: 2) | The payoff. For a photo, "Photo!" and wait |
| After | `placings*`, `pick.won/placed/lost` | 1 to 0 | Sudden calm, full sentences again |

## Vocabulary

- **Leading:** hits the front, goes on, takes over, heads them, sets the pace, makes the running.
- **Coming:** here comes, closing, reeling in, eating into the lead, finishing like a train,
  flying late, picking them off, making ground.
- **Going back:** fading, treading water, running out of steam, can't go with them.
- **Level:** side by side, nothing between them, locked together, matching stride for stride.
- **Margins:** only through the engine's `{gap}` words (a nose, a short head, a head, a neck,
  half a length… a long way). Say "{a} by {gap}", "{gap} clear" or "{gap} in it".
- **Stages:** the bell, the final lap, the last bend, the home straight, the line, the post.
  Not "the winning post": that trips the no-winner rule before the line.

Molandak-specific:

- They are tiny hedgehog-like runners who run themselves. There are no jockeys, riders, whips,
  saddles or reins. Use "tiny feet" and "little legs" at most once a race, as warmth, not as a
  joke on every line.
- A "lap" is a real lap: three laps of an oval. Use `{lap}`, `{done}` and `{togo}` as the engine
  supplies them.
- No pronouns for runners. Say the name again; callers do anyway.

## Photo finishes

- The engine always passes the winner as `{a}` and second as `{b}`. So a `photo` line must not
  contain a name: naming one runner, or the pair in winner-first order, gives the result away.
- The NEW `photo.named` pool takes `{x}` and `{y}` in lane order. It can only be wired if the
  engine supplies those.
- Keep several `photo` lines very short ("Photo!", "It's a photo!"). The slot's `maxMs` can be
  under 1.2 s.
- The reveal is the classic two-beat: "The print is in… {a}, by {gap}!"

## Things to avoid

- **Front-to-back lists longer than four names.** The order pools give `{a}`, `{b}`, `{c}` and the
  last runner `{z}`.
- **"Neck and neck" or other margin words outside `{gap}`** in `gap` and `closing`. Also any
  closeness claim in pools without a `.wide` variant (`early`, `lap`, `bell`, `nearLine`): they can
  fire 15 lengths clear.
- **Third-place, field or pack language in pools that fire in a match race.** Two runners is a
  duel, not a field.

## Sources

- Trouvain, J. and Barry, W. J. (2000). *The prosody of excitement in horse race commentaries.*
  ISCA Tutorial and Research Workshop on Speech and Emotion.
  https://www.coli.uni-saarland.de/~trouvain/trouvain_barry_2000.pdf
- Great British Racing, *Painting the picture: racehorse commentary.*
  https://www.greatbritishracing.com/features/painting-the-picture-racehorse-commentary/
- Wikipedia, *Race caller.* https://en.wikipedia.org/wiki/Race_caller
- Victoria Racing Club, *Matt Hill: just how does he remember 550 racehorses across Cup Week?*
  https://www.vrc.com.au/latest-news/matt-hill-just-how-does-he-remember-550-racehorses-across-cup-week/
