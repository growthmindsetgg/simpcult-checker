# Longer breaks between rounds, and a six-minute cycle

The two fights used to rush from one round to the next. From the cutover, a fight takes a real break, and each live game plays once every six minutes instead of five.

| | Before | Now |
| --- | --- | --- |
| Chog Fight, break between rounds | 5 to 8 s | 10 to 15 s |
| Moncock Fight, break between rounds | about 4 s | 12 to 14 s |
| Quiet time between two shows | 0.2 to 0.8 s | about 9 s |
| A round of each game | every 5 minutes | every 6 minutes |

**What happens in a break:** the bell, the walk to the corner, the stools and the cornermen, a slow-motion replay of the round's best moment, then "seconds out" and the next round. The clock shows how long is left. The commentators talk over the replay and call the corners out.

- **Starts** at 14:00 UTC on 2026-12-24 (`LIVE.rests` in `src/games/arena/live/schedule.ts`). Rounds before it are worked out, shown and called exactly as they were. This time never moves once a round of the new kind has opened.
- **Not changed:** the fighters, the odds, how the winner is drawn, how long a round of fighting lasts, the Derby's race, and how a round is checked.
- **Settings:** `FIGHT_RESTS` in `src/games/arena/config.ts` (how long a break is, and when its replay plays) and `LIVE.rests` (the timetable). Nothing to set in Vercel.
- **On a developer's machine only:** `NEXT_PUBLIC_RESTS_AT` moves the start, by the same rules as `NEXT_PUBLIC_DERBY_V5_AT`. The live site ignores it.
- **Commentary:** two new groups of lines for each fight, `rest.replay` and `rest.out`, in `.claude/skills/live-commentary/scripts/bank.txt`.
- **Going back:** once a round with the longer breaks has aired, don't put an older version back online. It would show different fights from the ones people bet on.

## The solo games take their time too

Same games, same odds, same answers from the server. Only the pace on screen changed.

| | Before | Now |
|---|---|---|
| Slot, shortest spin (after the lever) | 0.65 s | 1.1 s |
| Slot, one reel stopping after another | 0.23 s | 0.36 s |
| Slot, the held third reel when two match | 1.15 s | 1.5 s |
| Roulette, from the croupier's hand to the pocket | about 6.5 s | about 8 s |
| Roulette, chips left on the board after a spin (lost / won) | 1.9 s / 2.8 s | 2.8 s / 3.8 s |
| Blackjack, one card after another | 0.30 s | 0.44 s |
| Blackjack, the dealer's own draws | 0.52 s | 0.90 s |
| Blackjack, the pause before the hole card turns | 0.16 s | 0.48 s |
| Blackjack, chips left on the table to read the result | 1.8 s | 2.6 s |

- **Settings:** `MIN_SPIN_MS`, `STAGGER_MS` and `ANTICIPATION_MS` (`src/games/slot/ui/useSlotGame.ts`), `NORMAL` (`src/games/roulette/ui/ballPlan.ts`, and `FLAT` in `ui/sound.ts` for the flat wheel, which must match `FlatWheel.tsx`), `SWEEP_MS` (`useRouletteGame.ts`), `T` (`src/games/blackjack/ui/scene.ts`).
- **Reduced motion:** roulette and blackjack keep their short versions.
