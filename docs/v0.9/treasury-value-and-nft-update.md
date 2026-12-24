# Treasury value and the NFT update (v0.9.12)

**Version marker.** The brief for this work calls it "v0.9.5". That number was already used on 24 December 2026 for the roulette layout, and the site had moved on to v0.9.11, so this delivery is released and tagged as **v0.9.12**. The old tag stays where it is.

## 1. What the treasury and one NFT are worth

Shown on `/dao` and `/treasury`, next to what the treasury holds. The numbers roll to their new value; with reduced motion they just change.

```
intrinsic value per NFT = (treasury + (Monad TVL + MON market cap) / 10,000,000) / 421
```

| Part | Where it comes from |
|---|---|
| Treasury | MON, wrapped MON, approved coins and NFTs in the treasury, in dollars. The treasury's own Simp Cult NFTs count, at the recent sales price |
| Monad TVL | DefiLlama |
| MON market cap | CoinGecko, then CoinPaprika |
| 10,000,000 | the quality chain factor, `QUALITY_FACTOR` |
| 421 | every NFT there is, `SUPPLY` |

- The page shows every part, so anybody can redo the sum. Nobody holds the chain part: it is a score, not money, and the page says so.
- On 25 December 2026: treasury about $447, chain score about $87, about $1.27 per NFT.
- TVL and market cap are read again every 5 minutes. If a source is down, the last figure stays for up to a day with its time. A missing part is never shown as 0.
- **Code:** `src/lib/nftValue.ts` (formula), `src/lib/server/monadSize.ts`, `src/app/api/dao/chain/route.ts`, `src/components/dao/NftValue.tsx`, `Rolling.tsx`, `Balances.tsx`.

## 2. The NFT update page, `/treasury/nfts`

Anybody can see whether the NFTs show the new artwork, what is waiting for signatures and what was changed. The steps below appear for a connected signer of the treasury.

1. **Look at the pictures.** The main wallet's five (#86 to #90) in the founder style, the three founder gifts, and all 421, each with its moving picture and traits.
2. **Check the files.** Reads the details of all 421 and looks up every picture and video. Signing stays closed until this passes and simpcult.com serves the new details.
3. **Say who gets what.** An address for each founder gift, and a list for other NFTs (`12 0x…`, one on each line). Wrong addresses, NFTs the treasury doesn't hold and doubles are refused. A wallet that never sent anything on Monad gets a warning. An empty field leaves that NFT where it is.
4. **Sign it.** One treasury transaction holds the new artwork and up to 35 NFTs. The window lists every change and tries the transaction on the live chain first. The main wallet signs, the second key signs, then any wallet sends it.
5. **Change the collection picture.** The NFT contract has no place for one, so no transaction can change it. The logo and banner are there to save, with the steps for the marketplaces.

Under that, **What was changed** keeps each finished update: its day, transaction, artwork and new owners. It is read back from the chain, so nobody can write something into it that didn't happen. "Put the first artwork back" undoes the artwork with one more transaction. A sent NFT can't be taken back.

### Contract calls

| What | Call |
|---|---|
| New artwork for all 421 | `setBaseURI("https://simpcult.com/nft/")` on the NFT contract |
| Hand out an NFT | `safeTransferFrom(treasury, to, id)` on the NFT contract |
| Several at once | `MultiSendCallOnly.multiSend(...)`, plain calls only |
| Run it | `execTransaction(...)` on the treasury, with both signatures |

- The treasury owns the NFT contract, so the main wallet alone can't change the artwork: it needs the second key.
- The contract puts the number straight after the address, without `.json`, so the last `/` matters.
- **Never call `lockURI` in this flow.** It would fix the address for good.
- The contract doesn't announce new artwork, so marketplaces show the old pictures until somebody presses "refresh metadata".

### Where the files are

| Address | What |
|---|---|
| `/nft/<number>` | the details of one NFT |
| `/nft/all` | all 421 |
| `/nft/v1/<NNN>.webp`, `s/<NNN>.webp`, `<NNN>.mp4` | picture (1000 px), small picture (320 px), moving picture (720 px, 5 seconds, no sound) |
| `/nft/v1/collection-logo.png`, `collection-banner.png` | for the marketplaces |

The files are on our own site, so they last as long as the site does. IPFS would be more permanent; moving there later is one more `setBaseURI`. After the update, never rename or remove anything under `/nft`.

### The three founder NFTs

#1, #2 and #3 show a closed curtain until each founder has said yes to their portrait. To open one:

```
node scripts/nft-data.mjs "<collection folder>" 1
node scripts/nft-media.mjs "<collection folder>" 1
```

Name every founder who agreed (`1,3`), then release the site. It needs no signature.

### Settings and limits

| Name | Value | Where |
|---|---|---|
| `MOST_MOVES` | 35 NFTs in one transaction | `src/lib/nft/update.ts` |
| `KEEP` | 50 NFTs stay for collaborations; fewer gives a warning | `src/lib/nft/update.ts` |
| `NFT_BASE`, `FIRST_BASE` | the new and the first artwork address | `src/lib/nft/media.ts` |
| `FOUNDERS` | 1, 2, 3 | `src/lib/nft/media.ts` |

There are no new environment variables. The record is one new key in the points database, `nft:updates`.

### After the update

The front page's portrait wall and the faces next to players change to the new pictures by themselves: the wall within about ten minutes, a face that a browser has kept within about a day. If Monad doesn't answer, the front page simply shows the pictures it knows.

## 3. How it was tested

On a private copy of Monad with throwaway wallets, through the real page:

- new artwork and four gifts in one transaction: two signatures, sent by a third wallet, checked on the chain;
- the first artwork put back, then the new artwork again with 35 gifts at once; 36 refused;
- #86 to #90 stayed with the main wallet; a made-up transaction was refused for the record.

Not done: the real transaction. Only the treasury's two signers can do that.
