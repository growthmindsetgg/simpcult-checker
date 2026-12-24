# v0.9.1: a bigger Derby oval, and what the treasury holds

Written 2026-12-24.

## Molandak Derby v5

| | Before (v4) | Now (v5) |
| --- | --- | --- |
| Oval | 89 m a lap | 134 m a lap (1.5 times) |
| Race, gates to the first runner home | 49.5 s | 72 s |
| Whole show, at most | 57.5 s | 78.3 s |
| Gates open, in each five-minute cycle | 1:54 | 1:50.5 |
| Moncock Fight's bell | 2:56 | 3:09 |

- **Starts** with the cycle at 09:30 UTC on 2026-12-24 (`LIVE.derbyV5` in `src/games/arena/live/schedule.ts`, round 1842). Rounds before it are worked out exactly as they were shown. This time never moves once a race has aired.
- **Not changed:** the runners, the field size, the odds, how the winner is drawn, and how a round is checked.
- **The pace** is the one the race has always had: 5.6 m a second, against 5.4 before. v0.9.1 to v0.9.3 had this race at 6.3 m a second (142 m a lap in 68 s), which looked rushed. It was changed in v0.9.4, before any live race had run on it.
- **Why 72 s and not longer:** each live game plays once every five minutes, one at a time, and the two fights can take 110.2 s each. That leaves 0.3 s after the longest Chog fight, 0.2 s after the Derby and 0.8 s after Moncock. A longer race needs a longer cycle. (The cycle became six minutes later the same day, for the longer breaks: see [breaks.md](breaks.md).)
- **Following the show from game to game:** the gaps are too short for Chog's ring walks, so somebody who follows the action goes from Moncock's result to Chog's bell. The ring walks still play on Chog's own tab.
- **Commentary:** the longer race has room for more, so the analyst has six more early lines. A pass is called only when the runner really was behind (`COMMENTARY.race.passLengths`).
- **Settings:** `DERBY_V5` in `src/games/arena/config.ts`, `OVAL_GROWTH` in `src/games/arena/ui/three/molandak/layout.ts`. Nothing to set in Vercel.
- **Going back:** once a v5 race has aired, don't put a version older than v0.9.4 back online. It would show different races from the ones people bet on.

## What the treasury holds (the DAO page)

- The section now shows the Simp Cult treasury only. It used to add up holders' own wallets.
- **Until the treasury exists** it says so and shows no other wallet in its place.
- **Once it exists:** MON, wrapped MON, each approved meme coin with its amount, price and value in MON, each NFT by name, and the total.
- **Prices of coins** come from DEX Screener, from the deepest MON pool with at least 200,000 MON in it. No price is shown as "No price", never as 0, and the total says what it leaves out.
- **Prices of NFTs** (since v0.9.3) are what the collection has been selling for: the middle one of its last nine sales on OpenSea, read from the sales written on Monad (`src/lib/server/nftSales.ts`), so no account or key is needed. It needs at least three sales in 180 days, else it says "No price". It is read about once an hour and shared by all servers; if Monad doesn't answer, the last price stands for up to three days. It is not the floor (the cheapest one for sale).
- Only the coins and collections on the site's approved list are counted, so junk sent to the treasury doesn't show.
- **Code:** `src/lib/server/treasuryValue.ts` (sums), `treasuryHoldings.ts` (reading), `kept.ts` (keeps an answer for a while), `src/app/api/dao/balances/route.ts`, `src/components/dao/Balances.tsx`. What one NFT is worth: [treasury-value-and-nft-update.md](treasury-value-and-nft-update.md).
