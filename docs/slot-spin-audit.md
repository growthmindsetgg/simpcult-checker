# Slot spins: what two wallets did, and the limits since

**In one line:** two wallets pressed Spin on the real slot page for hours a day, up to 3,829 rounds in a
day, and nothing stopped them. Every wallet now has 500 rounds a day and a slower pace late in a long session.

## Why 20 users could use 400,000 commands

A spin cost about 38 database commands. 10,760 spins between 17 and 22 December made about 409,000
([outage audit](outage-audit-2026-12-22.md)). 98% of those spins were by two wallets.

Only one endpoint was involved, `POST /api/games/slot/spin`, once per spin. There was no loop or retry storm:
24,929 spins, 24,929 different seeds, one bet record each. The old limits (0.7 seconds between spins, 40 a
minute) stop a script that hammers the server. They allow 2,400 spins an hour, all day.

## What the two wallets did

Every spin since 27 November, from the export of 22 December, combined:

| | The two wallets | The other 12 players |
| --- | --- | --- |
| Spins | 23,884 (96%) | 1,045 |
| Most rounds by one wallet in a day, all games | 3,829 | 361, then 146 |
| Typical time to the next spin | 2 to 3 seconds | 3 seconds |

- **They played in the real page.** Their next spin comes later after a near miss and after a bigger win, by
  as long as the page's own animation takes. A script calling the server would have no reason to wait.
- **By hand or with help can't be told from the data.** From the code, holding Enter on the Spin button would have
  kept spinning, and nothing limited a long session.
- **Volume had a reward.** The weekly games board pays by net result, with at least 25 rounds, so more rounds mean
  more chances to stop while ahead.
- The odds and payouts worked as published: the house edge is the same on every spin.

## The rules now

The same for everyone, in `src/lib/server/playrules.ts`, checked in `src/proxy.ts` before a round costs anything:

| Rule | Number | Who meets it |
| --- | --- | --- |
| Rounds a day per wallet, all games | 500 (Admin, Usage can change it) | Nobody but the two wallets, on any day so far |
| Pace after 150 rounds in one session | 4 seconds between rounds | One session by another player, once |
| Pace after 300 | 6 seconds | The same session |
| On a busy day (70% of the games' share used) | Wallets past 100 rounds rest first | Keeps rounds for people who haven't played |
| Holding Enter | One press, one spin | |

- A session starts again after two minutes without a round. Live arena bets count towards the day but aren't slowed.
- The slot page waits by itself with the reels turning, so the slower pace shows no error.
- Open hands always finish. Sign-in, check-ins and posts are never limited by this.
- A request counts when it is made, so a spin the game then turns down (or a resend after a lost connection)
  uses one of the 500.
- The day's count is one atomic step in the database, so sending spins side by side doesn't get past it.
  A refused round costs nothing.
- Admin, Usage lists the day's busiest wallets.

## Why no bot detector

Even timing is not proof. In this data an ordinary player's long session was as even as the heaviest ones,
and published studies need thousands of samples to avoid blaming people. So nobody is banned or accused:
amount and pace are what count. Addresses aren't limited either:
phone networks put many people behind one.

## Checked

Every real round replayed through the new rules:

| | Rounds | Refused for the day | Slowed |
| --- | --- | --- | --- |
| Everyone else | 1,216 | **0** | 99, by 0.9 seconds on average, all in one session |
| The two wallets | 24,827 | 11,636 | 2,413 |

- The busiest day, 20 December, goes from 4,027 rounds to 762.
- Both wallets at their limit use about 28,500 of the 75,000 a day that games may use, on our meter. Before,
  one of them alone could use all of it.
- Whatever anyone does, games rest at 75,000, and sign-in, check-ins and points keep working.

## What it can't do

- One person with many wallets gets the allowance for each. The busy-day rule and the daily share still hold the total.
- Very careful automation can use up its 500 rounds.
- Free until 500 users: the plan can't be overrun, but on days with more than roughly 110 typical players games
  may rest before midnight UTC. The estimate and how to firm it up: [outage audit](outage-audit-2026-12-22.md), section 5.

## Sources

- UK rules for slots: at least 2.5 seconds a spin and no autoplay
  ([RTS 14](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-14-responsible-product-design),
  [RTS 8](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-8-autoplay-functionality)).
- Slow down before blocking: [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Bot_Management_and_Anti-Automation_Cheat_Sheet).
- Typical real slot sessions, 6.1 seconds between games: [763,490 sessions](https://pmc.ncbi.nlm.nih.gov/articles/PMC9981537/).
- Shared addresses on phone networks: [Cloudflare](https://blog.cloudflare.com/detecting-cgn-to-reduce-collateral-damage/).
