# Player names, the bots' names and the treasury's value

## A player's name

Whichever of Telegram or X a player links, that username is their name on the leaderboard, in the live arena and in the tour. With neither, it is the short wallet address.

- **X counts once it is verified.** Before that anyone could type somebody else's.
- **Both linked:** a proven name goes before a typed one, then the one linked first. The profile has a picker: Telegram, X or the wallet address.
- **Linked before 24 December 2026, 14:00 UTC (`NAMES_FROM`):** those players were told nothing shows unless they choose. They keep the wallet address and get a "Pick your name" card once.
- **Anyone who hid their Telegram stays hidden** until they choose otherwise.
- **If the choice can't be read,** the site shows the wallet address.
- **Finished live rounds** keep the names they were paid out under.
- The tick means the name is proven. The team's own usernames can't be taken by others, and an admin can remove a name.
- **Code:** `src/lib/points/names.ts` (the rules), `src/lib/points/telegram.ts` (reading and saving).

## The bots' names

About half of the house's bettors now carry a wallet-style name and the rest a word name (`BOT_ADDRESS_SHARE` in `src/games/arena/live/schedule.ts`). The addresses are made up, so they link nowhere. The "House" and "Bot" tags stay on every one, and house bets are still counted apart. Which bots bet, and how much, is unchanged.

## What the treasury is worth

On `/treasury` and under "What the treasury holds" on `/dao`: one total in dollars and MON, then every coin and NFT with its own price, and a link to the wallet's page on DeBank.

| | Where the price comes from |
| --- | --- |
| Approved coins | their deepest MON pool on DEX Screener, with at least 50,000 MON in it. Under 200,000 MON, the holding counts for at most a tenth of the MON in the pool |
| Any other coin | the same, and it always counts for at most a tenth of the MON in its pool. Without such a pool it is listed without a price |
| NFTs | the collection's floor on OpenSea. Without a key, the middle price of its latest sales, and the page says so |
| MON in dollars | CoinGecko, then CoinPaprika. If both fail, only MON is shown |

- **A coin's own name is shown only when it is plain and nobody else's.** Anyone can send the treasury a token called "MON"; such a coin goes by its address.
- **If a source fails,** the rest stands and the page says what is missing. A coin's last good price is kept for up to 20 minutes.
- **At most 150 other coins are read,** those on Monad's own list first. When there are more, the page says so.
- DeBank doesn't count NFTs, so its total is lower.
- **Code:** `src/lib/server/treasuryHoldings.ts` and, next to it, `treasuryValue.ts`, `otherCoins.ts`, `monPrice.ts`, `nftFloor.ts`; the page parts in `src/components/dao/`.

| Setting | |
| --- | --- |
| `OPENSEA_API_KEY` | turns the NFT prices into floor prices. Read on the server only. Optional |
