# Weekly prize limit (v0.9.15)

**The rule.** A weekly board prize is never higher than what the wallet bet in the games that week.
It starts with the week of Monday 28 December 2026 (00:00 UTC). Weeks before that keep whole prizes.

- Places don't change: the board is still ordered by net profit. Only the amount of a prize can be lower.
- What the limit takes off isn't paid to anybody. If a wallet is left out, the next one takes its place,
  limited by its own bets.
- Every SIMP Points stake counts, in the week it was placed, doubles included. A stake that was cancelled
  or handed back is taken off again. Wins don't count, and neither do sPoints bets.

**Where it is.**

| What | Where |
|---|---|
| First week | `POINTS_CONFIG.gameWeek.limitFrom` (a Monday, `YYYY-MM-DD`) |
| The sum | `weekPrize()` in `src/lib/points/config.ts` |
| The count | key `gweeks:<week>`, written in the same step as the bet (`apply` in `ledger.ts`) |
| The texts | Portal weekly board, the news line, Admin → Prizes |

A change to the rule should again start with a week that hasn't begun, and be on the site before it does.

**Good to know.** The count needs no new database command, so the points database isn't deployed again.
A wallet without a count gets the whole prize, and Admin → Prizes then shows its bets from the kept records.
Going back to v0.9.14 or earlier in the middle of a week leaves the bets of that time uncounted: look at
the list by hand before you approve it.

Demo: `/portal?fixture=prizelimit` in development.
