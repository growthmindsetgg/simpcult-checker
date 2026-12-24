# The Moncock booth: a boxing broadcast from the pit

Moncock Fight is roosters in gloves, in a brass-railed sand pit in a velvet-curtained back room.
It runs on the same fight engine as Chog: three rounds, jab, hook, kick and slam, knockdowns, and
a knockout in the last round. The booth must sound like a different sport. It is a professional
boxing broadcast: crisp, technical, ring-intelligent and mostly calm. It rises on big punches,
late drama and knockdowns.

## How the booth works

- **Play-by-play and analysis, two voices since v0.6.**
  - Graham Ashby (male, measured, older) says what landed: "{a} lands {shot}."
  - Leon Okafor (male, a former boxer, deeper and drier, a clearly different voice) says what it
    means: "That will catch the judges' eye." "Lovely hands." "Danger for {a} now." He gives the
    unofficial card and the stats, and answers when Graham hands over ("Leon, where's the
    edge?").
  - A boxing broadcast can't go long without an opinion. Leon speaks about one line in four;
    Graham's observation lines (the feel-out, the stats) still carry opinion of their own.
  - Leon never raises his voice above build: the knockdowns and the knockout are Graham's.
- **Call it, then get out of the way.** Short, clean sentences with full stops. Exclamation marks
  are rarer than in the Chog booth. When one comes, it means something.
- **Talk like a judge.** The ten-point must system scores each round 10-9 to the better fighter,
  10-10 when even, 10-8 with a knockdown and 10-7 with two. Judges look for:
  - clean, effective punching, weighted the most;
  - effective aggression, meaning aggression that lands, not just moving forward;
  - ring generalship, meaning who dictates distance and pace;
  - defence.

  So the booth's colour is about the jab, range, the centre of the pit, cleaner work, the cards
  and a 10-8 round.

## Tone map

| Moment | Pools | Tier | Sound |
|---|---|---|---|
| Introductions | `intro`, `intro.fav` | 1 | Facts: "Red corner, {red}. Blue corner, {blue}." |
| The bells | `round.first`, `round.mid`, `round.last` | 1, 1, 2 | "Round one. Let's see who claims the centre." |
| Work | `land`, `slip`, `whiff`, `block`, `clinch`, `feel`, `stats` | 0 | Technical and even: "Good {kind} by {a}. That will catch the judges' eye." |
| Building | `combo`, `big`, `taunt`, `tenSecs`, `control` | 1 to 2 | Approving, sharper: "That's ring generalship from {a}." |
| Danger | `hurt`, `up`, NEW `count` | 2 | "{a} rises at {count}. Can {a} see out the round?" |
| Peak | `down`, `ko`, `winner` | 3 | The jump from the calm booth is the effect: "Knockdown! {a} drops {b}!" |
| The cards | `roundEnd.*`, NEW `card`, `card.level` | 0 to 1 | "Bell. {a} nicked it, cleaner work." |
| After | `replay`, `verdict*` | 1 | Measured praise: "{a} wins, and deservedly so." |

## Vocabulary

- **Punches.** `_shots["moncock-fight"]` in phrasebank.json has the Moncock shot words:
  - jab: a crisp jab, a stiff jab, a snapping jab, a jab down the middle;
  - hook: a short hook, a whipping hook, a hook around the guard;
  - kick: a hopping kick, a leaping kick, a scything kick. This is the spur-leg swing, a hop
    with the leg swung through.
  - slam: a leaping overhand, an overhand from the air, a double-gloved hammer. This is the
    wing-flapping leap with both gloves hammering down.

  `KIND_WORD` maps slam to "overhand". Wire this map in place of Chog's when the game is Moncock.
- **Technique:** the jab, range, timing, feints, the guard, slipping and rolling, countering,
  cutting off the pit, the centre, pinned on the rail, cleaner work, effective aggression, ring
  generalship.
- **Scoring:** the cards, the judges, edged it, nicked it, a 10-8 round, a swing round, level on
  the cards.
- **The scene:**
  - the pit, the sand, the brass rail, the back room, the house;
  - say "the sand" or "the floor" instead of "the canvas";
  - say "the pit" instead of "the ring" ("ring generalship" is the one fixed exception);
  - don't say "velvet": it's a roster word.
- **Roosters:** crowing (the scene plays a crow on a taunt), puffing out the chest, the comb and
  the spurs. A little of this goes a long way. Never use roster words such as crest, spur or
  plume as ordinary words: no "spurred on", no "crestfallen".

## Why it must not sound like Chog

| | Chog (fight night) | Moncock (boxing) |
|---|---|---|
| A big shot | "Oh! {a} lands {shot}!" | "Good shot! {Shot} from {a}." |
| A takeover | "This is all {a} right now!" | "That's ring generalship from {a}. {b} is following, not leading." |
| A miss | "Wild {kind} from {a}, nowhere near!" | "{a} loads up on the {kind} and misses." |
| The bell | "Round one! Buckle up!" | "Round one. Here we go." |
| After | "What a war! {a} survives it!" | "A fine performance from {a}." |

The peaks (`down`, `ko`, `winner`) are just as loud in both booths. In Moncock they come out of a
calmer floor, so the jump is bigger.

## NEW pools for Moncock

These are in `_newPools["moncock-fight"]`, each with its `needs` and `fires`:

- **`card` / `card.level`:** the booth's own scorecard, `{score}` like "two rounds to nil" or
  "one round apiece". Build it from the `roundEnd.*` decisions, so it never leaks the ending.
- **`jab`:** the jab count in a round, `{nj}`.
- **`body`:** a body shot. Needs a per-strike head or body target, which the engine doesn't have.
- **`rail`:** pinned on the brass rail. Needs a position fact from the scene.
- **`accuracy`:** `{pa}`, from landed and thrown.
- **`count`:** the referee's count before `up`.
- **`down.again`:** a second or third knockdown, `{downs}`.
- **`decision`:** only if the engine ever ends a fight on points. Today every fight ends by
  knockout in round three, so this pool would never fire.
- **`feel.early` / `feel.late`:** round-aware feeling-out lines.

## Sources

- Wikipedia, *Boxing scoring* (the ten-point must system; 10-9, 10-10 and knockdown rounds).
  https://en.wikipedia.org/wiki/Boxing_scoring
- Title Boxing, *How to score a boxing match* (clean punching, effective aggression, ring
  generalship, defence). https://www.titleboxing.com/blogs/news/how-to-score-a-boxing-match
- Wikipedia, *Color commentator.* https://en.wikipedia.org/wiki/Color_commentator
- UFC.com, *Anik and Stann hone their craft in the booth* (laying out, play-by-play and analyst
  roles). https://www.ufc.com/news/anik-and-stann-hone-their-craft-booth
