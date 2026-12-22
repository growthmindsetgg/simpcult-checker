# Slot spins: what two wallets did, and the limits since

**In one line:** two wallets pressed Spin on the real slot page for hours a day, up to 3,829 rounds in a
day, and nothing stopped them. Every wallet now has 10 slot spins an hour and 50 a day.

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

The same for every wallet, in `src/lib/server/playrules.ts`, checked in `src/proxy.ts` before a round costs anything:

| Game | Limit per wallet |
| --- | --- |
| Slot | 10 spins an hour and 50 a day (clock hours and days, UTC) |
| Live arena (fights and races) | None |
| Roulette and blackjack | 500 rounds a day together (Admin, Usage can change it); 4 seconds between rounds after 150 in one session, 6 after 300; on a busy day, wallets past 100 rounds rest first |
| All | Holding Enter: one press, one spin |

- The first version, live for a few hours on 22 December, gave 500 rounds a day across all games. The counts started
  again with these rules, so nobody carries anything over.
- The slot page shows the spins left. A refusal says when the next ones come.
- Open hands always finish. Sign-in, check-ins and posts are never limited by this.
- A request counts when it is made, so a spin the game then turns down (or a resend after a lost connection)
  uses one up.
- The counts are atomic steps in the database, so sending spins side by side doesn't get past them.
- Nobody is or was banned. The limits only pause new rounds.
- Admin, Usage lists the day's busiest wallets.

## Why no bot detector

Even timing is not proof. In this data an ordinary player's long session was as even as the heaviest ones,
and published studies need thousands of samples to avoid blaming people. So nobody is banned or accused:
amount and pace are what count. Addresses aren't limited either:
phone networks put many people behind one.

## Checked

Every real spin since 27 November replayed through the slot limit:

| | Spins | Allowed | Refused |
| --- | --- | --- | --- |
| The two wallets | 23,884 | 1,113 | 22,771 |
| Everyone else | 1,045 | 283 | 762 |

- The busiest day, 20 December, goes from 3,759 spins to 88.
- Ordinary players meet this limit too: 8 of the other 12 would have, on 16 of their 34 days with spins, always
  the 10 an hour. That is the owner's choice: the slot is for a few spins, the live arena for long play.
- One wallet at the slot limit uses about 1,425 of the 75,000 a day that games may use, on our meter. Before, one
  wallet alone could use all of it.
- Live bets have no limit per wallet. What holds them is the daily share: whatever anyone does, games rest at
  75,000, and sign-in, check-ins and points keep working.

## What it can't do

- One person with many wallets gets the allowance for each. The busy-day rule and the daily share still hold the total.
- Very careful automation can use up its 50 spins.
- Someone betting on every live round all day is not limited.
- Free until 500 users: the plan can't be overrun, but on days with more than roughly 110 typical players games
  may rest before midnight UTC. The estimate and how to firm it up: [outage audit](outage-audit-2026-12-22.md), section 5.

## Sources

- UK rules for slots: at least 2.5 seconds a spin and no autoplay
  ([RTS 14](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-14-responsible-product-design),
  [RTS 8](https://www.gamblingcommission.gov.uk/standards/remote-gambling-and-software-technical-standards/rts-8-autoplay-functionality)).
- Slow down before blocking: [OWASP](https://cheatsheetseries.owasp.org/cheatsheets/Bot_Management_and_Anti-Automation_Cheat_Sheet).
- Typical real slot sessions, 6.1 seconds between games: [763,490 sessions](https://pmc.ncbi.nlm.nih.gov/articles/PMC9981537/).
- Shared addresses on phone networks: [Cloudflare](https://blog.cloudflare.com/detecting-cgn-to-reduce-collateral-damage/).
