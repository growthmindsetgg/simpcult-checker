# sPoints: what they are, what they cost, what they win

Written 2026-12-24, the Christmas double added on 2026-12-25. The numbers live in `src/lib/shop/prices.ts`; the tests beside it check these tables.

## What they are

- sPoints play every game exactly like Points. A switch at each table says which of the two you bet.
- Buying them never counts on a leaderboard, and neither does anything bet with them.
- They can't be sold, sent to another wallet or turned back into MON.

## What happens to a bet

| | |
| --- | --- |
| Bet with sPoints and win | The whole payout is paid in Points, the stake included |
| Lose | The sPoints are gone |
| Push, void, or a bet you take back | The same sPoints come back as sPoints |
| Boards | None of it moves a board. Points won this way are ordinary Points: what you bet with them later counts like any other bet |

The site never switches for you. If you don't have enough sPoints for a bet, it says so and does not touch your Points.

## Prices

Every MON of a payment is worth the rate of the biggest pack it reaches. The least is 10 MON, the most 50,000 MON at a time.

| Pay (MON) | sPoints per MON | sPoints | In the sale | Sale + Simp Cult NFT | Sale + NFT + Monad Card |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 50 | 500 | 750 | 875 | 950 |
| 50 | 100 | 5,000 | 7,500 | 8,750 | 9,500 |
| 100 | 110 | 11,000 | 16,500 | 19,250 | 20,900 |
| 500 | 120 | 60,000 | 90,000 | 105,000 | 114,000 |
| 1,000 | 130 | 130,000 | 195,000 | 227,500 | 247,000 |
| 5,000 | 140 | 700,000 | 1,050,000 | 1,225,000 | 1,330,000 |

- **Christmas sale:** 50% extra until 1 January 2027, 00:00 UTC. The clock is the time of the block the payment is in.
- **Christmas double:** while it runs, every sPoint you buy brings one ordinary Point with it. The dates and the rest are [below](#the-christmas-double).
- **Simp Cult NFT:** 25% extra. **Monad Card on Monad:** 15% extra. They add up, and each is worked out on the plain amount.
- **r3tards or Skrumpeys:** 15% off, so the 100 MON pack costs 85. **Any other listed NFT or token:** 5% off, so 95. The best one counts, once.

Example: a Simp Cult holder pays 100 MON in the sale. 100 × 110 = 11,000. Sale + 5,500. Holder + 2,750. Total 19,250.

## How a purchase works

1. The site quotes a price for your wallet and keeps the quote.
2. You sign one payment to the `SimpShop` contract. It passes the MON to the treasury in the same transaction and writes down who paid, for what, and how much.
3. The site reads that record from Monad and credits exactly that. The page never says what to credit.

A payment is credited once, whatever happens to the page. If you close it too early, it picks the payment up the next time, or you give the transaction to the Dirol ATM under "Paid, but nothing arrived?".

A quote stands for 30 minutes. Up to 24 hours after it, a payment still gets the quote's bonuses and discount, while the sale and the Christmas double go by the time of the payment. A payment without a quote, or handed in more than 90 days after it, gets the plain rate, with the sale and the double if they ran when it was paid.

## The Christmas double

Every sPoint you buy brings one ordinary Point with it. All the sPoints of a payment count, the extras too. The price stays the same.

It runs from **25 December 2026, 06:00 UTC, to 1 January 2027, 00:00 UTC**, the moment the Christmas sale ends.

| Pay (MON) | sPoints | Points with them |
| ---: | ---: | ---: |
| 10 | 750 | 750 |
| 50 | 7,500 | 7,500 |
| 100 | 16,500 | 16,500 |
| 500 | 90,000 | 90,000 |
| 1,000 | 195,000 | 195,000 |
| 5,000 | 1,050,000 | 1,050,000 |
| 100, with a Simp Cult NFT and a Monad Card | 20,900 | 20,900 |

Example: a Simp Cult holder with a Monad Card pays 100 MON. 100 × 110 = 11,000. Sale + 5,500. Holder + 2,750. Monad Card + 1,650. That makes 20,900 sPoints, and 20,900 Points with them.

- **The Points are like any others.** You can bet them in every game, and those bets count like any other bet with Points.
- **Getting them** moves nobody on a leaderboard and takes nothing from a season's pool.
- **When they arrive:** together with the sPoints, as soon as the payment is final on Monad.
- **An advert on the billboard** brings no Points.

### At the edges

| | |
| --- | --- |
| Quote from before the end, paid after it | Within the quote's 30 minutes you get what it said, Points included. Later than that, no sale and no Points |
| Paid before the start | No Points, however late the payment is handed in |
| Quote from just before the start, paid after it | The Points come too |
| Paid in time, handed in days later | The Points come too: the time of the payment counts. More than 90 days after the quote it is the plain rate and the sale, and as many Points |
| Paid without a quote | Points if the payment was made while the offer ran, as many as its sPoints |
| Several payments in one transaction | Each brings its own |
| The tab was closed after paying | The browser remembers the payment and collects it the next time you open the Dirol ATM, signed in with the same wallet. In another browser, give the Dirol ATM the transaction under "Paid, but nothing arrived?" |
| The sPoints arrived and then something failed | The page asks again by itself, and only the missing Points are added |
| Paid while the offer ran, but collected by a version of the site from before it | Only the sPoints arrived. Give the Dirol ATM the transaction again under "Paid, but nothing arrived?" and the missing Points are added |
| The same payment handed in again | Nothing more, and the same answer |

### Where it shows

- **A bar under the header** counts down to the end and leads to the Dirol ATM. Whoever closes it doesn't see it again while the offer runs. A game's own page, the tour, the ATM's page and the team's pages go without it.
- **A small sign in the header** takes its place where there is no bar, except on the ATM's page. Where the header has no room for the sign, the link to the ATM says "2×". The menu on a phone says it too.
- **The Dirol ATM** has the offer on top with the time left. It says how many Points each pack brings, and names both amounts once they have arrived.
- **At the tables,** a bet you can't cover brings up a note with a link to the Dirol ATM. It says that each sPoint has a real Point on top.
- **History** in the portal has a line for each: "sPoints bought" and "Points with your sPoints".
- **The admin** sees "sPoints sold" and "Points given with sPoints" for the season, on the Season tab beside "Games in / out". The public numbers of a season leave them out.

All of it but the history and the admin's numbers reads the dates from `OFFER` and stops by itself at the end.

### Where the rules live

| | |
| --- | --- |
| Dates and amounts | `OFFER`, `offerOn()` and `worth()` in `src/lib/shop/prices.ts` |
| Adding the Points | `claim()` in `src/lib/shop/server.ts`. The reason in the ledger is `shop:bonus`, with a receipt of its own for each payment, kept for good |
| Counting them | `src/lib/points/ledger.ts`: `sp_sold` for the sPoints and `shop_bonus` for the Points, apart from what goes in and out of the games |
| Never less than the page showed | `asGoodAs()` in `src/lib/shop/pay.ts`: with fewer Points in the quote, `buy()` in `client.ts` stops before the wallet opens |
| Bar, sign and countdown | `src/components/offer/`, where `where.ts` says which pages go without the bar, and `src/lib/shop/useOffer.ts` |

### Changing the dates, or ending it early

- Both dates are in `OFFER`. The end follows the sale's (`SALE.until`); give it a date of its own to part the two. The test of the dates in `prices.test.ts` changes with them.
- **To end it early,** set `until` to the time you deploy or a little later, never to a time that has passed: somebody who paid after that time and hasn't collected yet would get no Points.
- **Don't move `from` back,** and don't push `until` out once it has passed: older payments would bring Points when they are handed in again.
- **Have this version live before `from`.** An older one hands out only the sPoints, and the buyer's browser then forgets the payment. If anybody paid between `from` and the release, or while the site was back on an older version, run `claim(buyer, transaction)` once for each of those payments: the shop's `Bought` events name both, and only what is missing is added. Before the release, `from` can still be moved to a later time.
- `SHOP_PAUSED=1` stops the selling, and takes the bar and the sign in the header away with it. Payments already made still bring their sPoints and Points.

### The tests that hold it

| | |
| --- | --- |
| `src/lib/shop/__tests__/prices.test.ts` | The dates to the millisecond, and as many Points as sPoints for every pack and extra |
| `src/lib/shop/__tests__/claim.test.ts` | Both amounts arrive once, whatever the edge: before, after, late, without a quote, twice, or broken off in the middle |
| `src/lib/shop/__tests__/settle.test.ts` | A payment stays written down in the browser until it has been collected |
| `src/lib/shop/__tests__/useOffer.test.ts` and `src/components/offer/__tests__/where.test.ts` | The countdown keeps its place, prices change at the right moment, and which pages go without the bar |
| `src/lib/shop/__tests__/pay.test.ts` and `buy.test.ts` | The wallet never opens for less than the page showed |
| `src/lib/points/__tests__/spoints.test.ts` | No board and no pool moves, and the admin's two numbers are right |

## Adverts on the billboard

10,000 MON for 7 days on the Molandak Derby's boards, at most six at a time. An admin reads each one first, and the days start when it is approved. A refused advert is paid back by hand from the treasury.

## Limits that also hold for sPoints

- Slot and blackjack 10 to 1,000 a bet, roulette 10 to 5,000 a spin, single arena games 10 to 2,500, live events up to three picks of at most 5,000.
- The same number of rounds per hour and day as with Points.

## Switches

| | |
| --- | --- |
| Open the shop | `/shop/setup`: one signature, from any wallet. Possible once the treasury owns the NFT contract |
| Stop sales | `SHOP_PAUSED=1` in the site's settings (`true`, `yes` and `on` work too). Payments already made are still credited |
| Stop swaps at the ATM | `SWAP_PAUSED=1` in the site's settings (`true`, `yes` and `on` work too). Prices still show |
| Change prices, sale, bonuses, the Christmas double | `src/lib/shop/prices.ts` |
