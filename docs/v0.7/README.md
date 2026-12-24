# v0.7.5: findings and changes (2026-12-23)

What the owner's brief asked to have documented: roulette fairness, chip clearing, judge scoring and
boost math, plus the settings this release added. The two fight rules (independent judges, boosts
that pay back) ship in v0.7.6: see `docs/v0.6/boost.md` and `docs/v0.6/chog-v6.md` in that release.

## 1. Roulette: is it rigged when a number comes up twice?

**No.** The same number twice in a row is what a fair wheel does. After any spin, the chance that the
next one repeats it is 1 in 37 (2.70%). Over 20 spins, the chance of seeing at least one repeat is
40.6% (1 − (36/37)^19).

| Check | Result | A fair wheel |
|---|---|---|
| 120,000 spins of the pocket function | repeats 2.681% | 2.703% |
| the same, all 37 pockets even? | chi-square 35.3 | under 51.0 (95% limit, 36 degrees of freedom) |
| 4,000 spins through the real server code | 4,000 different seeds, repeats 2.65%, chi-square 35.1 | the same |
| 100 of those spins checked with the page's own "verify" | 100 of 100 match | 100 |

How a spin is decided: the server makes a new secret seed for every spin and publishes its hash
first. The pocket is a function of that seed, the player's seed and the spin's number. It never looks
at the bets or at the last result. A retried request answers with the same spin only when it is the
same request (so a lost connection can't charge twice).

What changed: the fairness panel now explains repeats in plain words (`roulette/ui/Fairness.tsx`).

## 2. Roulette: chips that stayed on the table

**The bug:** after a spin the old chips stayed on the layout, and players told us they had to reload the
page to get rid of them.

Now (`roulette/ui/useRouletteGame.ts`):

- **After a result the table clears itself:** 1.9 s after a loss, 2.8 s after a win (`SWEEP_MS`).
- **Take back:** a mode next to the chips. Tap a spot to take one chip off it, any time before the spin.
- **Undo** and **Clear** work until the spin starts.
- **Spin again** puts the same bet back on purpose. Nothing is ever staked again on its own.

## 3. Fight judges: whose score is whose

Every scorecard now names its corners: **"28 RED – 29 BLUE"**. The three-judge board has a red and a
blue column, with the higher score lit in its corner's colour. The result reads "RED BY SPLIT DECISION
· 29-28 …". The words come from `cardLabel` and `methodOf` in `arena/ui/timeline.ts`.

## 4. Guests: 3 tries per game

See `docs/eligibility.md`, section 4.

## 5. "Only 1 point"

See `docs/eligibility.md`, section 6.

## 6. Fonts

| Use | Face | Token |
|---|---|---|
| Shouted headings, 3D callouts | Saira Condensed 800 | `--callout` |
| Buttons, labels, section headings, every number | Saira 500–700 | `--display`, `--font-mono` |
| Reading text | Hanken Grotesk | `--font-sans` |
| The wordmark, neon signs, cards, felt, wheel numerals | Bodoni Moda (as before) | `--font-bodoni` |
| Hashes, seeds, addresses | the device's monospace | `--code` |

All three new faces are free under the SIL Open Font License 1.1. The files are Fontsource's Latin
cuts in `src/app/fonts/`, 86 KB together. Figures are tabular across the site, so a counting balance
doesn't jitter. Never use `--callout` for a number that counts: that face has no tabular figures.

## 7. DAO voting history

The 12 votes held on Telegram before the DAO are in `data/archive-proposals.json` and show under DAO →
Voting history. Vote 009 was still open in the screenshot it was taken from, so it has no result.
Votes whose date wasn't visible say "date not on record".

## 8. Live commentary

Still spoken live by the device's own voices: nothing is recorded. What changed is the writing and the
timing: new lines for all three games, gaps that vary instead of ticking, and limits on how far pitch
and speed may move. A line heard in the last three rounds now comes back far less often:

| Game | Lines repeated within 3 rounds, before | now |
|---|---|---|
| Chog Fight | 6.9% | 1.6% |
| Moncock Fight | 10.5% | 2.8% |
| Molandak Derby | 2.3% | 0.6% |

A more natural voice that runs on the player's own device is built but switched off until the owner has
listened to it. The steps to turn it on are in `voice.md`.

## 9. Ring, kits and crowd

- **Logos:** Monad's logo stands before its name on the ropes, the canvas and the kits, with no box behind
  it, and the eyes logo is above "Simp Arena". One place draws them all: `src/lib/brand/marks.ts`.
- **Derby crowd:** every fan is a Molandak (1,332 on a desktop, 838 on a phone; before: 733 and 238), in 10
  Derby shirts plus 10 from the other games. They react to the race, to your bet and to a tap.
- **Derby rail:** toned down, because its glow hid the runners and the crowd behind it.
- **Derby standings:** moved clear of the full-screen button, which covered the names on phones.
- **Simp radio:** its button moves to the right on the live games, off the stage's own sound button.
- **Canvas lettering:** each web font is now asked for by its own name. Asking for the whole font list is
  refused on a device without Arial, so the shirts and boards could keep the wrong letters there.

## 10. Casino sounds and big wins

- **Slot:** the reels have a motor, a tick for every symbol that passes and a clunk as each one stops, timed
  to the picture. A quiet lounge loop plays behind the spins; it fades after about 8 idle seconds and never
  plays while Simp radio is on. The music has its own button, remembered on the device.
- **Roulette:** new wheel, ball, fret, pocket and chip sounds.
- Every sound is generated in the browser: there are no audio files to load or license. Nothing plays before
  the first tap, and the sound stops when the tab is hidden or the page is left.

**Big win** (`BIG_WIN` in `src/games/shared/bigWinRule.ts`): fireworks on the slot, roulette and 21, and the
croupier claps where she is on screen. A win is big when either is true:

| Setting | Value | Meaning |
|---|---|---|
| `multiple` | 8 | it returned at least 8 times the stake |
| `points` and `profit` | 2,500 and 1.5 | it returned 2,500 points or more, with a profit of at least 1.5 times the stake |

With reduced motion on, a still glow shows instead.

## 11. Tables, shirts and masks

- **Roulette:** a violet wheel on Monad-purple felt, with Chog, Molandak, Moyaki and Monad's logo on the wheel,
  round the table and on the board. Every bet spot is where it was.
- **21:** matte cards with large corner numbers, a themed felt, chip stacks that grow with the bet, large
  totals, and Hit, Stand, Double and Split keys 66 px tall on a desktop and 58 px on a phone. Cards lift
  under the pointer and the dealer looks at your tap.
- **The croupiers** wear a Simp Cult t-shirt: white and purple at roulette, black and pink at 21.
- **Keone's jerseys** (`src/casino/character/jerseys.ts`): Simp Cult 421, Monad 143, R3tard 3, Skrumpeys 7, Chog 1
  and Molandak 10, each its own design.
- **Masks** (`src/casino/character/founders/`): Keone, James, Eunice, Bill Monday and John W Rich Kid, or none.
  They are fan-made caricatures, not affiliated with Monad. A saved mask that no longer exists becomes none.

## 12. The audit before release

All six games were played as a guest at phone and desktop size. Every result and payout compared was right:
24 of 24 roulette spins, 28 of 28 slot spins, 24 of 24 hands of 21, and every live round watched. What it
found, fixed in this release:

- The "last free try" card's links to another live game did nothing, and on a phone a tap could open the
  wrong one.
- Holding a number on the phone roulette board could drop a chip on a split nobody chose.
- On short phones the slot's title covered the guest card.
- The "All games" link above roulette took clicks only at its top edge.
- Guests on a phone couldn't see which try they were on.
- A guest's win now shows in their pretend points. It is still never stored, and the next try starts at 1,000.
- Leaving full screen puts you back where you were on the page.
- "Live now" ends with the show in the room you are watching.
- The rules popup's keys stay in reach on small phones.

**Known and left for later:** the "Live now" strip on the games page goes by each game's longest show, so it can
stay up after an early knockout. When Simp radio starts, the slot's music takes about a second to fade out.
The radio button can cover a control at some scroll positions. Safari, real phones and a real signed-in wallet
were not part of this audit.

## 13. Combined with the 22 December changes

Main moved on after v0.7.2 (the outage fixes, the points database, fair play limits, the wording pass).
v0.7.5 contains all of it. Where both sides had changed the same thing:

| Subject | What applies now |
|---|---|
| Guest play | Three tries per game (main still had one try in one game) |
| Fonts | Saira Condensed, Saira and Hanken Grotesk replace Inter and Bodoni in text; Bodoni stays on the brand's signs. Main's sizes, 13px floor and sentence case are kept |
| Slot limits | Main's: 10 spins an hour and 50 a day for a signed-in wallet. Guests' tries never reach the server, so they don't count |
| Points | Main's 2x on a holder's check-in, and this release's end of the drop to 1 point (section 5) |
| House names | Main's House tag and separate counts, also in the list of payouts |
| Text cut in this release | "Coming up" and the long hints in the live rooms stay out |

## Phone fix after the release (2026-12-23)

Found while checking the live site at phone sizes:

- **Slot, phone upright:** the controls had grown to two thirds of the screen and covered the reels. The
  six keys now sit on one row, the art credits moved below the first screen, and the "last spin" row is
  off (the counter already shows the result). The controls start at 55-70% of the screen, below the reels.
- **Slot, phone sideways:** the controls lay on top of the machine. They now have their own column on the right.
- **Simp Radio button:** on phones it was back over roulette's first chip and 21's points. The styles that
  move it searched for the words on the button, and those words had changed. They now use the
  `data-simp-radio` mark, and `src/components/__tests__/css-labels.test.ts` stops any style from
  depending on a label's wording again.

## 14. v0.7.6: judges and boosts (2026-12-23)

Both apply to rounds that lock at or after **14:30 UTC on 2026-12-23** (`LIVE.chogV7.at` and
`LIVE.boostBackAt` in `src/games/arena/live/schedule.ts`). The times never move once a round has aired under them.

| Subject | What applies | Where |
|---|---|---|
| Chog Fight judges | Each of the three scores the fight on their own, so the cards differ from fight to fight. The winner on the cards is always the winner of the fight. The board names the sides, for example "28 RED – 29 BLUE" | `config.CHOG_V7`, [chog-v6.md](../v0.6/chog-v6.md) |
| Boost on the winner | Every boost bought on it is paid back in full | [boost.md](../v0.6/boost.md) |
| Boost on the loser | One random roll of 3%, 4% or 5% (one, two or three boosts) to be paid as if it had won. Its seed is separate from the fight's and is shown after the round | `BOOST_BACK` in `live/boost.ts` |

A boost never changes who wins, or what anyone else is paid.
