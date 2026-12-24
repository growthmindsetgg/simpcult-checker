# sPoints: what they are, what they cost, what they win

Written 2026-12-24. The numbers live in `src/lib/shop/prices.ts`; the tests beside it check this table.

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
- **Simp Cult NFT:** 25% extra. **Monad Card on Monad:** 15% extra. They add up, and each is worked out on the plain amount.
- **r3tards or Skrumpeys:** 15% off, so the 100 MON pack costs 85. **Any other listed NFT or token:** 5% off, so 95. The best one counts, once.

Example: a Simp Cult holder pays 100 MON in the sale. 100 × 110 = 11,000. Sale + 5,500. Holder + 2,750. Total 19,250.

## How a purchase works

1. The site quotes a price for your wallet and keeps the quote.
2. You sign one payment to the `SimpShop` contract. It passes the MON to the treasury in the same transaction and writes down who paid, for what, and how much.
3. The site reads that record from Monad and credits exactly that. The page never says what to credit.

A payment is credited once, whatever happens to the page. If you close it too early, it picks the payment up the next time, or you give the transaction to the Simp ATM under "Paid, but nothing arrived?".

A quote's bonuses and discount hold for 24 hours. A payment without a quote is worth the plain rate.

## Adverts on the billboard

10,000 MON for 7 days on the Molandak Derby's boards, at most six at a time. An admin reads each one first, and the days start when it is approved. A refused advert is paid back by hand from the treasury.

## Limits that also hold for sPoints

- Slot and blackjack 10 to 1,000 a bet, roulette 10 to 5,000 a spin, single arena games 10 to 2,500, live events up to three picks of at most 5,000.
- The same number of rounds per hour and day as with Points.

## Switches

| | |
| --- | --- |
| Open the shop | `/shop/setup`: one signature, from any wallet. Possible once the treasury owns the NFT contract |
| Stop sales | `SHOP_PAUSED=1` in the site's settings. Payments already made are still credited |
| Stop swaps at the ATM | `SWAP_PAUSED=1` in the site's settings. Prices still show |
| Change prices, sale, bonuses | `src/lib/shop/prices.ts` |
