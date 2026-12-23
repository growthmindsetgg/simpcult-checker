# Who earns real SIMP Points: the eligibility list, the community holder path, Simp day and the guest trial

Last updated 2026-12-23. This page records the rules and why they are set that way. The code is
the source of truth:

| What | Where |
|---|---|
| The list of NFTs and memecoins | `src/lib/eligible.ts` (one list for the server check and every piece of copy) |
| Categories and buckets | `src/lib/points/eligibility.ts` |
| The on-chain check | `src/lib/points/chain.ts` (`partnerCalls`, `readPartnerHoldings`) |
| Simp day | `POINTS_CONFIG.simpDaily` in `src/lib/points/config.ts`; `src/lib/points/simpday.ts` |
| The guest trial | `GUEST_TRIAL` in `src/games/shared/guest.ts` |

## 1. The list (as of 2026-12-20)

A wallet holding **at least one** of these can earn real points. Simp Cult holders earn in the
holders' pool. Holding any other item puts a wallet in the community pool as a "community
holder". These rules still apply too: a Monad Card (once it is switched on) or 50+ transactions
on Monad also gets a wallet in.

- An NFT counts from 1 (`balanceOf(wallet) >= 1`).
- A memecoin counts from `minHolding` whole tokens, so a dust amount never counts.
- All entries are on Monad mainnet (chain 143).
- All 13 NFTs are ERC-721: on-chain, ERC-165 returned true for `0x80ac58cd` and false for `0xd9b67a26`.
- All 8 memecoins are 18-decimal ERC-20s launched on nad.fun.

### NFTs

| # | Collection | Address | Link | Why it's here |
|---|---|---|---|---|
| 1 | Simp Cult | `0xd8830709f8527033e03f44217ad093624997e60f` (`NFT_ADDRESS`) | https://opensea.io/collection/monad-simp-cult | Our own collection. Always first. |
| 2 | Skrumpeys | `0xb0dad798c80e40dd6b8e8545074c6a5b7b97d2c0` | https://opensea.io/collection/skrumpeys | Named by the team as "Skrumpers"; the collection is actually called skrumpeys. #1 on Monad by all-time volume. |
| 3 | r3tards | `0x200723a706de0013316e5cd8eba2b3f53dd90c29` | https://opensea.io/collection/r3tardsnft | Named by the team. |
| 4 | Chog Genesis | `0xc96d31f8626c6d03fae5dcd3d61e3fb9f4a73763` | https://opensea.io/collection/chog-genesis | Named by the team ("Chog NFT"). This is the official Chog collection: its OpenSea page has the badge and links to chog.xyz. #1 by 7-day and 30-day volume. |
| 5 | The 10k Squad | `0x818030837e8350ba63e64d7dc01a547fa73c8279` | https://opensea.io/collection/the-10k-squad-350905768 | Top by 30-day volume. OpenSea badge. |
| 6 | Sealuminati | `0xaeaa920165fd7ce58a0e0772ffc97f06626572cd` | https://opensea.io/collection/sealuminati | Top by 30-day volume. **No badge, and its site is blank.** |
| 7 | LilStars | `0xcabf3c04b90f4fe1b521fcaf4acb25d5df478e52` | https://opensea.io/collection/lilstarrrs | Top by 30-day volume. **No badge; its site shows no address.** |
| 8 | The Bobs | `0x890f24bdc5e7338ba544aa2001ddcd6fcdaaaf31` | https://opensea.io/collection/bobmonad | Top by 30-day volume. bobmonad.com links to it (the NFT side of $BOB). |
| 9 | LootGO Compass Genesis | `0xa3522ea57c0bc48e602e2fe9f3929309d9618d96` | https://opensea.io/collection/lootgo-compass-genesis | Top by 30-day volume. OpenSea badge (a game pass). |
| 10 | The Daks | `0x9f8514cebee138b61806d4651f51d26c8098b463` | https://opensea.io/collection/the-daks-663099383 | Top by 30-day volume. **No badge; it has only an X account.** |
| 11 | Monafuku Cafe | `0xb6f9ba0511edced7491b06f33201b494575017eb` | https://opensea.io/collection/monafuku-cafe-monad | Top by 30-day volume. OpenSea badge. |
| 12 | Molandaks | `0x36982448e77658b8f58f4665696e3173d1e696c2` | https://opensea.io/collection/molandaks-monad | Top by 30-day volume. OpenSea badge. Fits the Molandak Derby game. |
| 13 | Overnads | `0xfb5ba4061f5c50b1daa6c067bb2dfb0a8ebf6a8d` | https://opensea.io/collection/overnads-348402649 | Top by 30-day volume. **No badge, no site and no X account.** |

The NFTs marked in bold (Sealuminati, LilStars, The Daks, Overnads) have no OpenSea badge and no
project page that shows their address. Each address is the contract that OpenSea and
MonadVision index for that name, so it is the real traded collection. But no project has
confirmed it. Drop these four if you want only entries confirmed by a badge or a project site.

The next two in line, if an NFT is dropped:

1. Spiky `0x43577cc08c03d4017177eb1e43f5f8077c41c765` (5,142 MON in 30 days)
2. Monalotls `0x84d274f27f45f4d2f02d9df809252f2623ab592e` (3,254 MON in 30 days)

### Memecoins (ordered by 7-day volume)

| # | Token | Address | Minimum to count | Link | Notes |
|---|---|---|---|---|---|
| 1 | $CHOG (Chog) | `0x350035555e10d9afaf1566aaebfced5ba6c27777` | 10,000 | https://www.chog.xyz/ | Named by the team. The only Monad meme in the top 40 pools by 24h volume. chog.xyz shows this address. |
| 2 | $EMO (emonad) | `0x81a224f8a62f52bde942dbf23a56df77a10b7777` | 12,000 | https://emonad.lol/emo.html | Named by the team. The site's buy links use this address. |
| 3 | $MONCOCK | `0x405b6330e213ded490240cbcdd64790806827777` | 70,000 | https://moncock.wtf/ | Named by the team. The site shows "CA:". |
| 4 | $BOB | `0x21e325b059cd83d4037c82f0f5998ba2df3d7777` | 180,000 | https://bobmonad.com/ | The site's buy links use this address. |
| 5 | $MOLANDAK | `0x7b2728c04ad436153285702e969e6efac3a97777` | 40,000 | https://molandakcto.xyz/ | Named by the team. The site shows "Contract Address". |
| 6 | $SHRAMP (shramp) | `0x42a4aa89864a794de135b23c6a8d2e05513d7777` | 40,000 | https://www.shramp.me/ | The site shows "Contract Address". |
| 7 | $MOE (Moe) | `0xd8e004acba279417c04c0633cb5a21ceca207777` | 75,000 | https://monadmoe.com/ | monadmoe.com shows this address. **Its volume looks bot-driven**: about 650 trades a day on about $832, roughly $1.28 a trade. The site's pitch ("Hold $MOE. Claim Monad rewards") fits reward-claim churn. It meets the liquidity and official-source rules, but it is the most debatable entry. GeckoTerminal doesn't index its pool, so it has no 7-day figure and is placed by 24h volume. |
| 8 | $JAMES (The Busy Bull of Monad) | `0x43cf5407bda1400498b8064d50a7e17528d87777` | 11,000 | https://nad.fun/tokens/0x43cF5407BDA1400498b8064d50A7e17528d87777 | Named by the team. **It has no project site**: its links are one person's X account and a Telegram group. It is the only JAMES contract on Monad, and nad.fun's Trending list shows this address. It has the lowest volume on the list. |

Each minimum is the smallest round number of whole tokens worth at least about **US$5** at the
2026-12-20 DexScreener price. At these market caps prices move fast, so **re-price the minimums
every season**.

**The cheapest way in is cheap.** NFT floors on the list go as low as about $2–3, and the
memecoin minimums are about $5. Anyone can buy a pass for the price of a coffee. That is why
community holders get no welcome bonus (section 2), and why they earn in the 1% community
sub-pool rather than the holders' pool.

### How the list was researched (2026-12-20)

All figures were read on 2026-12-20. MON was about $0.00838.

The Monad market is very thin right now. Across the whole chain, NFTs traded about $1.1k in 24
hours, and only one meme pool cleared the top-40 cutoff (about $2.3k a day). "High volume" here
means the most active of a quiet market.

Ranking rules:

- **NFTs:** the four named by the team come first. Then come the top ten Monad collections by
  OpenSea 30-day volume, minus Llamao (see "Left out"), so nine are listed. 24-hour figures were
  not used, because a single sale reorders them. Only 10 collections traded at all in the last
  7 days.
- **Memecoins:** ranked by 7-day volume, summed from GeckoTerminal daily candles on each token's
  main pool. To be included, a token needed at least $10k of liquidity and an official source
  showing the address. Tokens named by the team were kept even when they missed these rules.

Sources:

| Source | Used for |
|---|---|
| OpenSea top collections (`chains=monad`, 7d / 30d / all-time) and collection pages | Volume, floor, owners, verified badge, contract, links |
| MonadVision NFT dashboard | 24h and all-marketplace all-time volume, holders |
| GeckoTerminal API (network `monad`) | Meme 24h / 7d / 30d volume, liquidity, pools |
| DexScreener API | Price, liquidity, market cap, 24h volume, finding lookalikes |
| nad.fun (Trending and the token list) | A cross-check for tokens that GeckoTerminal misses. MOE was found this way. |
| The projects' own sites | The token address as each project publishes it |
| Monad RPC (`eth_getCode`, `name`, `symbol`, `decimals`, `totalSupply`, ERC-165) | On-chain confirmation of every listed address |

Magic Eden could not be read: its Monad API returns 404 and the site refuses fetches. Its
volumes are missing from these figures.

### Left out, and why

| Item | Why |
|---|---|
| Llamao `0x21d95addcebe87bea4e49534595f242af002d068` | Ranked #12 by 30-day volume, but its site (llamao.xyz) is dead and it traded under $100 in 30 days. It also had no badge. |
| Voting Escrow DUST (veDUST) | A vote-escrow lock position for Neverland Money's DUST, not a community collection. Its floor of about $0.67 would make it a near-free pass. |
| Estova Trading Cards | ERC-1155 with a list of card ids. Floor about $1.26. |
| LilStarsBlindBox | The unrevealed-box twin of LilStars, from the same deployer. A duplicate. |
| Chogi Genesis, Chogies Genesis | Linked from neither chog.xyz nor the verified Chog Genesis page, and the two share an owner. Chog Genesis is the official Chog NFT. |
| Monadverse | 7.14M MON all-time volume, but no sales now. Dormant. |
| SPIDERMON (meme) | About 11.4k transactions a day on about $1.1k of volume. Bot churn. |
| ANAGO (meme) | Its site is paused (HTTP 402) and lookalikes exist, so the address can't be verified. |
| NADS, WRAITH (memes) | Liquidity of about $6.6k, below the $10k rule. WRAITH is a utility token, not a meme. |
| Cake, BNCB, SAVVA.M, LVMON/LV, IGN, JOE | Not memes: stock, reward and DeFi tokens. |
| Other nad.fun memes seen | Market cap under about $20k and liquidity under about $6k. Dead or dust. |

### Lookalike tickers (never list these)

Copycat tickers are common on launchpads, so use only the addresses above. These are known
lookalikes:

- **MONCOCK:** "MONcock" `0xa0525ac20c372c8ea328db790191a2f16f3e2969`
- **MOLANDAK:** "molandak" by monfunimals `0xd32e9ddd968b18e8429f2d1da7efb2cc1f01d42d`. A different project.
- **CHOG:**
  - "chog" `0x0de6c50fe941f2bc46c0190ba6cbd44fe0bb7777`
  - "BURNING CHOG" `0xfd97581d397622f6e6662917ea3deeefb9f57777`
  - "Chogi" `0x5e1b1a14c8758104b8560514e94ab8320e587777`, a separate CTO meme

The repo's own guard list for lookalikes is `NOT_THESE` in `src/lib/staking/config.ts`.

## 2. The community holder path (category `partner`)

The categories, checked in this order (the first that applies wins):

| Category | Label | Who | Bucket (sub-pool) | Welcome bonus | Posts |
|---|---|---|---|---|---|
| `holder` | Simp Cult holder | Holds a Simp Cult NFT and hasn't missed a snapshot | `active` (holders' pool) | Yes, after holding 69 min | X posts about Simp Cult, alpha |
| `card` | Monad Card holder | Holds a Monad Card (while `MONAD_CARD_ENABLED`) | `card` (community 9%) | Yes | Simp posts, alpha |
| `active_monad` | Active Monad user | 50+ Monad transactions | `amu` (community 1%) | Yes | Simp posts |
| `partner` | Community holder | Holds a listed item other than Simp Cult | `amu` (community 1%), shared with active Monad users | **No** | Simp posts |
| `none` | Not in this season | None of the above | (none) | No | (none) |

Community holders:

- check in every day, make simp posts, and get Simp day and the Telegram multiplier;
- can bet the real points they earn in the games, and place on the weekly game board (it skips
  only `none`);
- have no budget or split changes: they share the `amu` sub-pool with active Monad users.

Why there is no welcome bonus: an NFT or a few dollars of a memecoin can be passed from one fresh
wallet to the next, and each wallet would collect the bonus. Active Monad users still get it,
because 50+ transactions cost real use to fake. If a wallet has both, it counts as an active
Monad user, keeps its welcome bonus, and the list isn't read for it.

A holder that missed a holding snapshot moves to community for the rest of the season. It can
earn as a community holder through any listed item except Simp Cult.

### The on-chain check and what it costs

- **Who it runs for:** only wallets that would otherwise be `none`. Holders, card holders and
  active Monad users never trigger it. The tx count is read first.
- **The read:** one `publicClient.multicall` with `allowFailure: true` and `batchSize: 0`. That
  is a single Multicall3 `aggregate3` `eth_call` containing a `balanceOf` for every listed
  contract except Simp Cult: today 12 NFTs plus 8 memecoins, 20 calls.
- **Caching:** `{pts}:partner:<address>` holds the list of items the wallet holds (`[]` for
  none) for 10 minutes, either way.
  - Cached: 1 Redis GET.
  - Not cached: 1 GET, 1 SET with a 600-second expiry, and 1 RPC call.
  - Selling the item takes effect within 10 minutes.
- **Failures:**
  - Any qualifying read is enough: the wallet is a partner and the answer is cached.
  - If nothing qualifies and some reads failed, one of the failed reads could have been the
    qualifying one. The check throws HTTP 503 "couldn't read monad right now — try again in a
    minute" (`chain_unavailable`), the same as the tx count does, and caches nothing.
  - An RPC hiccup is never reported as "not eligible".
  - Failed contracts are logged by name and address (`[points] partner check: …`).
  - **Watch for:** a listed contract that always reverts would give every wallet that holds
    nothing else a 503. The log names the contract: drop it from the list.

## 3. Simp day (the daily 2×)

Config: `POINTS_CONFIG.simpDaily` in `src/lib/points/config.ts`.

| Flag | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false` turns it off everywhere: no badge, no hint, no 2×. |
| `multiplier` | `2` | The factor on a simp day. |
| `triggers` | `["x_post", "simp_post"]` | Post kinds that switch it on: a holder's X post about Simp Cult (which must say simp) and a community simp post. |
| `samePostDay` | `true` | The post itself must be from that UTC day (X's status id gives the time). Last week's posts can't be saved up to switch on later days. An older post inside the 7-day window still pays, at 1×. Set to `false` to let any in-window post switch it on. |

What it does:

- **Switching it on:** the first verified post of a trigger kind on a UTC day switches it on for
  that wallet. The post must be checked through X's oEmbed and come from the wallet's verified
  handle.
  - An unverified handle can't post, so it can't switch it on.
  - An admin-approved legacy slip or the claim post never switches it on.
  - If the post's payout is refused (for example, the budget is empty), the switch-on is undone
    and a retry can switch it on.
- **What it doubles:** everything the wallet earns from activities (check-ins, X posts, simp
  posts, alpha) for the rest of the UTC day.
  - The post that switched it on is doubled too: the flag is set just before that post is paid.
  - Earlier payouts that day stay as they were.
  - Alpha is paid when an admin approves it, so it is doubled if the wallet's simp day is on at
    approval time, whenever it was submitted.
- **When it ends:** 00:00 UTC. Every wallet can still earn without it, at 1×.
- **Where it applies:** in `payActivity` (`src/lib/points/activity.ts`), as weight units, in the
  same place as the Telegram factor. The two multiply: 3× Telegram on a simp day is 6×. The
  instant slice, day shares and season-end shares all follow inside the same pool budgets. The
  day share still tops nobody up past 5% of the day's pot; what an action pays on the spot is
  no longer cut by that cap (2026-12-23, see section 6).
- **What it never touches:**
  - game stakes and payouts (doubling winnings would make backing both sides a sure profit)
  - the weekly game board
  - welcome bonuses
  - admin grants
  - the holding drop

  None of these go through `payActivity`.
- **Ledger:** a doubled payout carries `meta.simpDay = 2`, and the portal ledger shows "· simp day
  ×2". `meta.multiplier` stays the Telegram factor.
- **Store:** one key per wallet per UTC day, `{pts}:simpday:<address>:<YYYY-MM-DD>`, holding
  `{at, kind, sub}` with a TTL of about 50 hours. Only that day's key is read.
  - 1 GET per activity payout and per `/api/points/me`.
  - 1 SET NX per switch-on.
  - A DEL only if the payout is refused.
- **API:** `/api/points/me` returns `simpDay: { enabled, active, multiplier, endsAt, since }`.
  The check-in and post quotes include the factor. `/api/points/checkin` returns `simpDay`.
- **Portal:**
  - While it's on, a badge reads "Simp 2× today · ends 00:00 UTC · 5h 12m left".
  - While it's off, a hint on the "Post on X" quest reads: post "simp" on X today and everything
    you earn today counts double.
  - The Standing panel and "How points work" table explain it.

## 4. The guest trial (games, no sign-in)

Config: `GUEST_TRIAL` in `src/games/shared/guest.ts`.

| Flag | Default | Meaning |
|---|---|---|
| `enabled` | `true` | `false` shows signed-out visitors only "Sign in", as before the trial existed. |
| `startPoints` | 1,000 | Pretend points a guest starts with. |
| `maxPoints` | 1,000 | The most pretend points a guest can hold or stake in total. |
| `rounds` | 3 | Tries **per game** before that game locks for the session (owner, 2026-12-23; it was one round across all games). |
| `name` | 2–20 characters | A guest name is required to start. It is asked for once and shared by every game. |
| `namePattern` | letters, digits, space, `.`, `_`, `-` | The characters a guest name may use. |
| `storageKey` | `simp:guest:v2` | The start of the `sessionStorage` keys, one per game (`simp:guest:v2:slot`). Bump the version if the format changes. |
| `version` | 2 | The format version stored inside the value. A mismatch reads as no session. |
| `resultHoldMs` | 1,600 | How long a result stays on screen before the next try (or the lock). |

- A guest gets **3 tries in each of the six games**, 1,000 pretend points per try. The badge on the
  table counts them ("try 2 of 3").
- After the third try that game shows a locked card: sign in, or try another game that still has
  tries left (the card links to them).
- The session lives in the browser tab. A reload keeps the count. A new tab or a restarted browser is
  a new session with fresh tries.
- A live-arena round counts as one try, however many stakes are on it. Cancelling every stake of the
  round before betting closes gives the try back.

Guests can't earn or lose real points: nothing is stored on the server and there is no ledger.
Real points need a signed-in wallet that is in the season (sections 1 and 2).

A signed-in wallet that can't cover the smallest stake sees a note in every game in place of
dead keys (`src/games/shared/NoPoints.tsx`). The note says "No SIMP Points on this wallet yet.",
then the list sentence, the 50+ transactions path, and a link to the portal.

## 5. Updating the list

1. **Verify every address twice:**
   - **On-chain**, on Monad mainnet (chain 143): `eth_getCode` is non-empty, and `name`, `symbol`
     and `decimals` match. For NFTs, also check ERC-165: `0x80ac58cd` is true for ERC-721.
   - **Against an official source**: the project's own site, or a verified marketplace page that
     links to the project.
2. **Never add an address from `NOT_THESE`** in `src/lib/staking/config.ts`, or any other
   lookalike. A wrong address sends people to buy the wrong token.
3. **Edit `src/lib/eligible.ts` only.** The server check, the portal's "What counts" list, the
   refusal messages and the game notes all read from it.
   - Setting an entry's `address` to `null` hides it everywhere and keeps it in the file.
   - ERC-1155 entries need `standard: "erc1155"` and `tokenIds`.
4. **Re-price the meme minimums every season**, to about US$5 of whole tokens at the current
   price, and update `ELIGIBLE_AS_OF`.
5. **Re-rank before each season.** At these volumes, 7-day rankings can reorder within days.
6. **Run `npm test`.** `src/lib/points/__tests__/partner.test.ts` checks that the list builds one
   call per contract and that minimums are converted to base units.
7. Any change reaches wallets within 10 minutes, when the partner cache expires.

## 6. The end of "only 1 point" (2026-12-23)

Some wallets were getting 1 point for everything they did, and read it as a ban. **There is no ban
list anywhere in the code.** Two pacing rules caused it, and both are changed.

| | Before | Now |
|---|---|---|
| The 5% wallet cap (`pace.walletCapShare`) | Applied to instant payouts. A wallet that reached 5% of its pool's day got 1 point an action until 00:00 UTC. | Applies only to the midnight day share. Instant payouts never look at it. |
| A busy day (instant payouts past 25% of the pool's day) | Every action paid 1 point. | Every action pays a quarter of its usual instant amount (`pace.slowShare`, 0.25). |

With few players, 5% is quickly reached: a check-in and three posts on a 3× Telegram factor and a
2× simp day already pass it. So the most active holders hit it daily. Live season data on 2026-12-23
showed two holder wallets and one community wallet sitting exactly on their caps.

What still limits payouts:

- A pool can never pay out more than its day's allowance. Only when that is used up does an action
  pay 1 point (its receipt), and its full weight still counts at the season's end.
- The season budgets, the splits between pools and the posting limits are unchanged.

This reverses part of the 2026-11-27 rule that no wallet may take more than 5% of a day. To bring it
back, make `instantFor` in `src/lib/points/pace.ts` look at the wallet's own total again. Tests:
`src/lib/points/__tests__/pace.test.ts`.
