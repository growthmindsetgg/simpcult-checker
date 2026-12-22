# Outage audit: the points database limit, December 2026

**Cause in one line:** the free Upstash Redis plan answers 500,000 commands a month, one slot spin used
about 38 of them, and the bets of two wallets playing for hours made about 7 in 10 of all commands.
It was the amount of play, not the number of visitors.

| Outage | From | To | What stopped |
| --- | --- | --- | --- |
| 1 | 17 December, between 08:27 (last recorded action) and 17:49 UTC | 17 December 17:49 UTC, second database connected | Points, games |
| 2 | 22 December 00:12 UTC | 22 December 09:12 UTC, moved to Cloudflare. Sign-in was back at 08:34 | Points, games, check-ins, sign-in |

No balance was lost: all 10,395 values were compared after the move and matched.

## 1. What hit the limit

- **Resource:** commands to the Redis database that holds points, sign-in codes and game rounds. Not
  Vercel functions, not bandwidth (275 MB of 10 GB), not storage (27 MB of 250 MB).
- **Mechanism:** Upstash bills every command, and a script is billed for each call inside it. The
  script that moves points makes about ten, and a round moves points twice (bet, win) and keeps its
  fairness records. A spin cost 32 to 44 commands. Past the limit every request is refused, reads too,
  until the month ends.
- **Upstash's own count (second database):** 603,426 commands: 355,602 writes and 247,824 reads.

  | Day (UTC) | Commands | Running total | Spins | Arena bets |
  | --- | --- | --- | --- | --- |
  | 17 December, from 17:49 | 93,812 (the rest of the total; includes copying the data in) | 93,812 | 1,464 | 13 |
  | 18 December | 69,318 | 163,130 | 1,337 | 140 |
  | 19 December | 131,220 | 294,350 | 2,978 | 144 |
  | 20 December | 187,624 | 481,974 | 3,759 | 381 |
  | 21 December | 117,919 | 599,893 | 1,222 | 733 |
  | 22 December | 3,533 | 603,426 | 0 | 13 |

  The total passed 500,000 during 21 December. Upstash kept answering that day and refused from 00:12 UTC
  on the 22nd. 18 and 19 December had nearly the same arena play, and the extra 1,641 spins came with 61,902 extra
  commands: 37.7 each, which agrees with the 38 measured on a test copy.
- **Why it wasn't seen coming:** nothing counted commands. The second database repeated the first
  one's outage 4.3 days later because the move changed where commands went, not how many there were.

## 2. Who was there

"User" means a wallet that checked in, played or posted.

| | 1 to 17 December (first database) | 17 December 17:49 to 22 December 00:12 (second) |
| --- | --- | --- |
| Unique users | 13 | 14 |
| Users on a full day | 0 to 9 | 8 to 12 |
| Actions | 12,665 | 12,357 |
| Actions by the two busiest wallets | 12,300 (97%) | 11,925 (97%) |

- **All time:** 20 unique users since 27 November; 12 on the busiest day, 21 December.
- **Requests:** about 12,000 between 07:45 UTC on 21 December and the stop at 00:12 UTC (estimated from 24 samples of the
  live log).
- **Spikes:** 1,268 bets between 03:00 and 04:00 UTC on 19 December, 1,003 between 01:00 and 02:00 on
  20 December. The largest day was 20 December: 3,759 spins and 381 arena bets, by 9 users.
- **During outage 2:** the live log has about 1,400 requests, our own checks included. 300 of them failed, 110 of those a
  signed-in points page. The log doesn't say which wallet asked, so **the number of people affected can't
  be known**. The day before had 12 active users. Two wallets had 8 live bets waiting; the daily job
  settles them.

Not known: visitors who never signed in. Nothing counts them.

## 3. What used it up

Second database, from its receipts (exact counts) and the measured cost of each action:

| Activity | Count | Commands, about | Share of 603,426 |
| --- | --- | --- | --- |
| **Slot spins** | 10,760 | 409,000 (344,000 to 473,000) | **68%** |
| Live arena bets | 1,424 | 40,000, settling not included | 7% |
| Everything else: points pages, boards, race polling and settling, sign-in, 39 check-ins, 34 posts, 100 table bets, the copy on 17 December | | about 155,000, by subtraction | 26% |

The two busiest wallets: 10,563 of the spins and 1,311 of the arena bets, about 438,000 commands (73%). Their
typical gap between spins was 2.6 and 3.4 seconds. That fits quick play by hand as well as a script; the
data can't tell which. The first database gives the same picture: 12,325 spins in December, about
468,000 commands.

By **requests** the picture is different (21 December, sampled): live arena polling 38%, pages 30%,
points, boards and sign-in 23%, spins and bets 6%. Polling is many cheap requests; spins are few expensive
ones. An earlier note blamed open arena tabs. Over the
whole period that was wrong: spins were the main cause. On the last day, 21 December, it was partly right:
spins were about 39% of that day's commands, and arena bets, polling and pages were the rest.

## 4. Preventing it

Done, all free:

| Change | Effect |
| --- | --- |
| Database moved to Cloudflare | 100,000 requests **a day** instead of 16,129 commands a day. The worst case is until 00:00 UTC, not until the 1st |
| Spins need fewer commands | 24 to 33 instead of 32 to 44 |
| Games rest before the limit | 25,000 a day stay free for sign-in, check-ins and payouts |
| Boards and season meters shared for five minutes | Repeat views cost nothing |
| Meter, alerts and games switch in Admin, Usage | It shows before the limit is reached |
| Sign-in works without the database | People can still get in |

Recommended next, free:

1. **A daily round allowance per wallet** (for example 500). Two wallets can use up everyone's games
   today; this is the one change aimed at the actual cause. It is a game rule, so it is the owner's call.
2. **One shared answer for live race polling.** An open race tab costs about 480 requests an hour.
3. **Match the meter to Cloudflare.** Our count reads about 1.5 times what Cloudflare counts, so games
   rest too early. After one normal day, compare with Cloudflare's own numbers, then raise Admin, Usage,
   Daily limit (130,000 would still leave a margin).
4. **A second copy that works.** The daily copy goes to the old Upstash database, locked until about 1 January.

Low cost, only if play outgrows the free plan: Cloudflare Workers Paid, or Upstash pay as you go
($0.20 per 100,000 commands). The busiest day so far, 187,624 commands, would have cost about $0.38 there.

## 5. How many users fit

Estimates, not a load test. A typical user day (everyone but the two busiest wallets, since 16 December)
is a points visit, a check-in, 11 rounds and, assumed, half an hour with a race open.

| | Users a day |
| --- | --- |
| **Conservative:** last week's real mix, two non-stop players among them | about 10, and games may rest on the busiest days |
| **Middle:** typical users only, today's settings | about 110 |
| **Optimistic:** typical users only, at what Cloudflare really counts | about 290 |
| Check-in only, no games | about 900 |

- **The middle and optimistic rows may be too high.** They add up the measured cost of each page and round.
  On 21 December everything except spins came to about 6,000 commands per active user, before the fixes made
  pages cheaper. After a week, divide Admin, Usage by Admin, Users for the real figure.
- **One non-stop player equals about 65 typical users** (1,500 spins a day). At today's settings, games rest
  after about 2,600 spins in a day. The 16, 19 and 20 December totals were above that, so on
  such a day games would rest until 00:00 UTC while check-ins and points carry on.
- **At the same moment:** 40 wallets spinning without pause worked in a test against a stand-in database.
  100 people watching a race for an hour use about half a day's limit. Conservative 40 at once,
  optimistic 100. Not tested on the live database.

## Where the numbers come from

- Counts: `node scripts/outage-audit.mjs <export.rdb>` on the 22 December Upstash export. Private: it holds
  wallets' data and is not in this repo.
- Commands per day: the Usage page of the old Upstash database, read on 22 December.
- Cost per action: `docs/database-limit.md`, "Measured". A user day there is 110 commands; a spin on
  Cloudflare was 13.8 requests and 19.5 rows written, and 28.5 on our meter.
- Requests: the Vercel log. 21 December is 24 samples of 50 rows, each weighted by how fast rows arrived;
  the outage was read row by row, except about 8 minutes from 07:12 UTC.

## User numbers in the dashboard

Admin, **Users**: unique, repeat and first-day users for any dates, by day or week, and all-time.

| Term | Meaning |
| --- | --- |
| Active user | A wallet that checked in, played a round or sent a post that UTC day |
| Unique | Different active wallets in the period |
| Repeat | Of those, active on two or more days up to the end of the period |
| First day | The rest. Unique = repeat + first day |
| Signed in | Also wallets that only opened their points page |

- **Data:** one set per month, `{pts}:userdays:<YYYY-MM>`, members `<DD><a or s><address>`. A mark is
  written after a bet, check-in, post (`a`) or points page (`s`), once per wallet, day and server
  (`src/lib/points/users.ts`). About one command per person per day. The sums are in `usermath.ts`.
- **History:** filled in once, by itself, from the check-in receipts. In the export, the wallets that
  checked in on a day were exactly those that did anything: 150 of 150 user-days.
- **Limits:** a person with two wallets counts twice; visitors who never sign in don't count.
- Players see the count of wallets active in the last 7 days on the season panel.
