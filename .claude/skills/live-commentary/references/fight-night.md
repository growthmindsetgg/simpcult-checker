# The Chog booth: fight night

Chog Fight is the big-event show: a pay-per-view ring walk, an arena, fireworks, then three
rounds of punches and kicks that end in a knockout. The voice is the fans' voice, larger than
life. It sells every big shot, enjoys the theatre, and loses it completely at the knockout.

## What the booth does

From UFC.com's piece on its booth, and Harold Williams' *A history of wrestling commentary*:

- **Play-by-play steers. The colour voice explains** what we are seeing and why. Since v0.6 the
  booth has both: Dutch Malone (male) calls it, larger than life; Kat Reyes (female), a former
  fighter, gives the why in short, warm, knowing lines ("Textbook sprawl.", "Lovely work.",
  "Pure high-flyer. {a} wants the big moment."). Kat reacts after Dutch's call, never over it,
  answers when Dutch hands over ("Kat, who's got the edge so far?"), talks specialties in the
  lulls, and is never at peak: the knockdown, the climb and the landing up top are Dutch's.
- **The power of shutting up.** It isn't wall-to-wall commentary. Leave air after a knockdown and
  at the count. The crowd and the sting fill it.
- **Sell the impact and the stakes.** A big shot should land in the voice ("Oh! {a} lands
  {shot}!"). The stakes rise with every round ("Final round! Everything on the line!").
- **Bring the crowd in.** "Listen to this crowd!", "The place explodes!", "Still in the clinch, and the boos ring out!"
- **Energy for the biggest fights,** without screaming every line. The show still needs steady
  lines (`land`, `slip`, `clinch`, `stats`) so the peaks stand out.

## Tone map

| Moment | Pools | Tier | Sound |
|---|---|---|---|
| Lights out, ring walks | walk-out `open`, `red`, `blue` | 2 | Big announcement, pyro energy |
| Billing | `fav`, `dog`, `even`, `tape`, `form` | 1 to 2 | Hype with a fact: who's favoured, who's dangerous |
| The bells | `round.first`, `round.mid`, `round.last` | 2, 1, 2 | "Round one! Buckle up!" |
| Steady action | `land`, `slip`, `whiff`, `block`, `clinch`, `feel`, `stats` | 0 | Quick and descriptive, a little wit |
| Building | `combo` (two), `taunt`, `tenSecs`, `clinch.long`, `replay` | 1 | The crowd stirs |
| Takeover | `control`, `big`, `combo` (three or more), `hurt` | 2 | Clearly louder: "This is all {a} right now!" |
| Peak | `down`, `ko`, `winner` | 3 | Bursts: "Down goes {b}! {Shot} from {a}!" |
| Drama | `up` | 2 | "{a} gets up at {count}! What heart!" |
| After | `roundEnd.*`, `verdict*` | 1 to 2 | Breath out, then the story of the fight |

## The top rope (Chog v6)

A flying move with `top: true` gets two calls from Dutch: the climb before contact
(`flying.climb`: "Going up top!", "Up top!", only when the beat leaves room for it) and the landing
(`flying.top`, `flying.top.cover`, `flying.top.miss`); a knockdown off the top says so in its shot
("{shot} off the top"). Kat may add `colour.top` after the move's quiet window. "Top rope", "up
top", "off the top" and "climbs the corner" are said only for a `top` move.

## Chog Fight v3: wrestling, the pin, the judges

From LIVE.chogV3.at (script version 5; live/schedule.ts), a Chog fight ends one of three ways:
a knockout, a pin, or a decision after three 24 s rounds (rates in config.ts CHOG_V3; rounds
before the cutover, and Moncock, keep v2). The booth is always fight night for v3.

| Moment | Pools | Tier | When (commentary/fight.ts) |
|---|---|---|---|
| A takedown or a throw | `takedown` ({move}: MOVES) | 1 round one, else 2; a suplex or slam 2 | at the slam |
| Straight into a cover | `takedown.cover`, `flying.cover` ({move}) | 2 | at the slam / the contact, instead of `takedown` / `flying` (a separate cover line has no room before the kick-out) |
| A shot stuffed | `stuffed` ({a} sprawls, {b} shot) | 1 | at the sprawl |
| Ground-and-pound | `ground` | 1 | as it starts (often talked over by the takedown) |
| Off the top / a flying knee | `flying` ({move}); a miss `flying.miss` | 2 / 1 | at contact (a flying knockdown or KO uses `down` / `ko`, {shot} = the move) |
| The cover | `cover` (2–4 words) | 2 | as the referee drops, after ground-and-pound (the move's line is cut short to leave it room), ending before the kick-out or the three: the same pool either way |
| The kick-out | `nearFall` (at two), `nearFall.one` ({a} kicks out) | 3 / 2 | at the kick-out |
| The three | `pin` ({a} the winner) | 3 | at the third slap (plan.koHit), priority 10 |
| The pin's winner | `winner.pin` | 3 | 2.3 s after the hold ends, then the verdict at +6.4 s |
| The final bell | `distance` | 2 | the last bell of a decision: no names |
| The cards | `judges`, then `scorecard` × 2 and `scorecard.last` ({score}) | 1, 1, 2 | at each card (plan.cardAt) |
| The suspense | `suspense` / `suspense.split` | 2 | before the raise: no names, never winner/wins/won/victory |
| The hand raise | `raise` / `raise.split` | 3 | plan.koHit, priority 10: the decision's last base line |

Rules for v3 lines:

- **Nobody is named in a decision's outro until the hand goes up.** `{score}` is read high
  score first ("twenty-nine, twenty-eight") and never says whose card it is; the ticker shows a
  whole line when it starts, so the cards can't give the decision away.
- **The cover never tells.** A cover that will be kicked out of and the one that ends the fight
  draw from the same pools (`cover`, `takedown.cover`, `flying.cover`); only the kick-out
  (`nearFall`) or the three (`pin`) says which. Keep some `*.cover` lines to 3–4 words: before a
  kick-out at two there's about 1.5 s.
- **No pick lines in v3.** The live show calls one general commentary (no viewer's pick); a pin
  or a decision has no `pick*` pool.
- "The final round" is round three only (a fight stopped in round two never had one); "ten
  seconds left" only in a round that gets there.
- `{a}` in `nearFall` is the one kicking out; in `stuffed`, the one stuffing the shot.
- Moves come with their article from `MOVES` (fightLines.ts): "a suplex", "a running spear",
  "a flying knee". Lines say `{move}` with no "a" in front.

## Vocabulary

- **Strikes:** cracks, rocks, tags, rattles, uncorks, unloads, connects, lets the hands go,
  teeing off.
- **Shots,** from `SHOTS` in fightLines.ts (`{shot}` / `{Shot}`): lightning jab, monster hook,
  booming kick, sledgehammer smash. Lines say `{shot}` with no "a" in front: the shot words carry
  their own article.
- **Momentum:** taking over, all {a} right now, momentum swinging, owns this round, found the
  range.
- **Hurt:** wobbled, on rubber legs, in real trouble, holding on.
- **The count and the finish:**
  - "It's all over" is used only at ten, in `winner`.
  - The `ko` line describes the knockdown, never the result: "{b} is down!", "Flat on the
    canvas!"
  - The result comes at the count of ten.
- **Crowd:** the arena, the place, the fans, the roof.

## The ring walk

Timing is from `ui/three/chog/entrance.ts`:

- Lights out at 0, and the `open` line must finish before red walks at about 2.6 s (2.7 s budget).
- The red corner walks from 2.6 s and blue from 11.4 s. Each walk is 9.8 s, and the fighter
  climbs into the ring about 5.9 s into it.
- Billing (`fav`, `dog`, `even`) comes 0.9 s into the aisle, with a 2.8 s budget.
- Lights up at 21.2 s brings `tape` or `tapeEven`, before the 25 s window closes.

Rules:

- Name the corner as it walks (`red` says `{red}`, `blue` says `{blue}`).
- Never say who will win, never "knock out" or "KO", and never "bot", "AI" or "computer".
- Use only facts that are public while betting is open: the favourite from the odds, and form
  from `live/form.ts`.
- No signature ring-announcer catchphrases. Build the hype from the situation: "The lights go
  down… it's fight night!", "Out of the tunnel, {red}!"

## Writing tips for this booth

- **Mix sentence shapes.** Use exclamations ("Bang!"), rhetorical questions ("Are you kidding
  me?"), name-first lines ("{a} unloads!") and crowd lines.
- **Comedy is welcome in the downtime.** For example `clinch.long`: "Somebody tell them it's a
  fight, not a hug-a-thon!" Never put a joke in a peak line.
- **Keep peak lines short.** `ko` can get 1.5 s or less in reduced motion, so keep several of
  four words or fewer.

## Sources

- UFC.com, *Anik and Stann hone their craft in the booth.*
  https://www.ufc.com/news/anik-and-stann-hone-their-craft-booth
- Williams, H. (2025), *A history of wrestling commentary.*
  https://www.harold-williams.com/2025/07/a-history-of-wrestling-commentary.html
- Wikipedia, *Color commentator* (the play-by-play and colour split).
  https://en.wikipedia.org/wiki/Color_commentator
