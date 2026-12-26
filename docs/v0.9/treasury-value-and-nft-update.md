# Treasury value and the NFT update (v0.9.12)

**Version marker.** The brief for this work calls it "v0.9.5". That number was already used on 24 December 2026 for the roulette layout, and the site had moved on to v0.9.11, so this delivery is released and tagged as **v0.9.12**. The old tag stays where it is.

## 1. What the treasury and one NFT are worth

Shown on `/dao` and `/treasury`, next to what the treasury holds. The numbers roll to their new value; with reduced motion they just change. **Since v0.9.16 the card also projects the shop's income**, and says so.

```
base                          = treasury without its own Simp Cult NFTs + (Monad TVL + MON market cap) / 10,000,000
value without future income   = base / NFTs outside the treasury
projected value per NFT       = (base + yearly shop income x 3) / NFTs outside the treasury

yearly shop income            = MON sold for in the last 30 days / days counted x 30 x 12, at today's price of MON
days counted                  = days since the shop opened, at least 1 and at most 30
```

| Part | Where it comes from |
|---|---|
| Treasury | MON, wrapped MON, approved coins and NFTs in the treasury, in dollars. Its own Simp Cult NFTs come out of both sides: out of the sum, and out of the number it is divided by |
| Monad TVL | DefiLlama |
| MON market cap | CoinGecko, then CoinPaprika |
| 10,000,000 | the quality chain factor, `QUALITY_FACTOR` |
| NFTs outside the treasury | 421 (`SUPPLY`) less what the treasury holds now |
| Shop income | every payment to the shop's contract, read from Monad |

**What counts as income**

- Payments for sPoints, and for adverts that were let on the billboard. An advert that waits, was refused or had its MON returned doesn't count.
- Not payments by the team's own wallets: the treasury itself, the wallets that sign for it now, the three it was made with, and any in the setting `TEAM_WALLETS` (addresses with commas between them).
- Not donations or other MON sent to the treasury, because they don't go through the shop.

**What the card says**

- The big figure is called "Projected value per NFT" and is shown in dollars and MON (since v0.9.17; the value without future income is no longer shown beside it, by the owner's decision). The text under it says how much was sold, in how many days, by how many wallets, that it assumes the pace holds for three years, and that it falls if sales slow. A young shop's figure moves a lot: one day without a sale lowers it at once.
- The goal bar ($15, `GOAL`) counts real sales only: MON sold for in the last 30 days, of the MON a full 30 days would need.
- If the payments can't be read, the card shows the value without future income under that name and says why. It never projects from 0 or from figures older than about three hours.
- It is the cult's own estimate. Nobody holds the chain part, and an NFT gives no right to payouts. The page says both.

**Worked example**, 26 December 2026, 05:18 UTC, MON at $0.0087949: treasury $444.38 less $214.42 of its own NFTs, chain score $86.46, 292 NFTs outside, so $1.08 without future income. The shop had sold for 1,215 MON in 1.82 days, which is about 20,000 MON in 30 days, so $22.80 projected. The goal needs about 12,800 MON in 30 days.

- TVL and market cap are read again every 5 minutes. If a source is down, the last figure stays for up to a day with its time. A missing part is never shown as 0.
- Shop payments are read at most every 15 minutes and kept in the store under `shop:income:<shop>`, so a known payment is never asked for twice. **A new shop contract needs its opening time in `OPENED` (`shopIncome.ts`)**; without it nothing is projected.
- **Code:** `src/lib/nftValue.ts` (formula), `src/lib/server/shopIncome.ts` (income), `src/lib/server/monadSize.ts`, `src/app/api/dao/chain/route.ts`, `src/components/dao/NftValue.tsx`, `Rolling.tsx`, `Balances.tsx`.

## 2. The NFT update page, `/treasury/nfts`

**The new artwork is on since 25 December 2026, 12:17 UTC:** treasury transaction #3, [`0x5554…6cb2`](https://monadvision.com/tx/0x5554cfded977f78c2d7f00e8e994a76fea7783dd271c583da831cbc1f4596cb2). All 421 show it, and no NFT changed hands. The founder gifts #1 to #3 are still in the treasury.

Anybody can see whether the NFTs show the new artwork, what is waiting for signatures and what was changed. "All 421 NFTs show the new artwork" is only said once each of them has been read from the chain. The steps below appear for a connected signer of the treasury.

1. **Look at the pictures.** The main wallet's five (#86 to #90) in the founder style, the three founder gifts, and all 421, each with its moving picture and traits.
2. **Check the files.** Reads the details of all 421 and looks up every picture and video. Signing stays closed until this passes and simpcult.com serves the new details.
3. **Say who gets what.** An address for each founder gift, and a list for other NFTs (`12 0x…`, one on each line). Wrong addresses, NFTs the treasury doesn't hold and doubles are refused. A wallet that never sent anything on Monad gets a warning. An empty field leaves that NFT where it is.
4. **Sign it.** One treasury transaction holds the new artwork and up to 35 NFTs. The window lists every change and tries the transaction on the live chain first. The main wallet signs, the second key signs, then any wallet sends it.
   - **What comes next** stands above the waiting signatures: which wallet has to sign now, with a button to change to it, or "Send" once both signatures are there.
   - A change that waits already isn't prepared a second time. One that only repeats another is called a copy; a signer can take it off the list, or every later treasury transaction has to wait behind it.
5. **Change the collection picture.** The NFT contract has no place for one, so no transaction can change it. The logo and both banners are there to save, with the steps for OpenSea (see [below](#the-collections-picture-on-the-marketplaces)).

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
- The contract doesn't announce new artwork, so marketplaces may show the old pictures for a while. The change of 25 December 2026 was sent at 12:17 UTC. At 15:00 UTC OpenSea had the new artwork of all 421, though "Refresh Metadata" had been pressed for eight of them only.

### Where the files are

| Address | What |
|---|---|
| `/nft/<number>` | the details of one NFT |
| `/nft/all` | all 421 |
| `/nft/v1/<NNN>.webp`, `s/<NNN>.webp`, `<NNN>.mp4` | picture (1000 px), small picture (320 px), moving picture (720 px, 5 seconds, no sound). #1 to #3 are called `founder-1` to `founder-3` |
| `/nft/v1/collection-logo.png` | the collection's logo (1000 px) |
| `/nft/v1/collection-banner-wide.jpg`, `collection-banner-phone.jpg` | its banner for computers (2800x1050) and for phones (1920x1080). `collection-banner.png` is the older one, cut like the banner on X |

The files are on our own site, so they last as long as the site does. IPFS would be more permanent; moving there later is one more `setBaseURI`. After the update, never rename or remove anything under `/nft`.

### The three founder NFTs

#1, #2 and #3 showed a closed curtain until each founder had said yes to their portrait. All three have, and the curtains are open since 25 December 2026. Their files are `/nft/v1/founder-1.webp`, `s/founder-1.webp` and `founder-1.mp4` (and 2 and 3): names that never showed a curtain, because browsers and marketplaces keep a picture for a year.

```
node scripts/nft-data.mjs "<collection folder>" 1,2,3
node scripts/nft-media.mjs "<collection folder>" 1,2,3
```

Leaving a number out closes its curtain again; take its three `founder-…` files away with it (the tests ask for that). Opening or closing one needs no signature, only a release of the site. The details don't say whose face a founder's mask shows.

### Settings and limits

| Name | Value | Where |
|---|---|---|
| `MOST_MOVES` | 35 NFTs in one transaction | `src/lib/nft/update.ts` |
| `KEEP` | 50 NFTs stay for collaborations; fewer gives a warning | `src/lib/nft/update.ts` |
| `NFT_BASE`, `FIRST_BASE` | the new and the first artwork address | `src/lib/nft/media.ts` |
| `FOUNDERS` | 1, 2, 3 | `src/lib/nft/media.ts` |

There are no new environment variables. The record is one new key in the points database, `nft:updates`.

### After the update

The front page's portrait wall and the faces next to players change to the new pictures by themselves: the wall within about ten minutes, the faces within about a day, because kept copies of the old ones have to run out first. If Monad doesn't answer, the front page simply shows the pictures it knows.

### The collection's picture on the marketplaces

The NFT contract has no field for a collection picture and announces no changes, so this part is done by hand on each marketplace. What their own pages said on 25 December 2026:

**OpenSea**

- The treasury can't sign in there: OpenSea [doesn't support wallets that need several signatures](https://support.opensea.io/en/articles/8867089-what-crypto-wallets-can-i-use-with-opensea).
- Only the collection's owner or somebody they added [may edit it](https://docs.opensea.io/reference/update_collection_metadata). OpenSea [reads the owner from the contract](https://docs.opensea.io/docs/contract-level-metadata), and that is the treasury since 24 December 2026. OpenSea's own data on the collection (`GET /api/v2/collections/monad-simp-cult`, read on 25 December 2026) names the treasury as its only editor. So the main wallet, which owned the contract before, most likely can't edit any more: ask support.opensea.io first to let it.
- [Banners](https://support.opensea.io/en/articles/8867024): studio.opensea.io, the collection, "Overview Page", the pencil, one banner for computers and one for phones, "Publish Changes".
- [Name, text and links](https://support.opensea.io/en/articles/8867025-how-do-i-edit-my-collection-details): "Collection Details". "Add collaborator" there lets another wallet edit too. No page says where the square logo is changed; look there first.
- [Sizes](https://support.opensea.io/en/articles/8867028-creator-faq): banner 8:3, on phones 16:9, up to 50 MB.
- An NFT that shows its old picture: "More", then "Refresh Metadata" on its page. For all of them at once OpenSea [sends you to its support](https://support.opensea.io/en/articles/9981745-why-is-my-nft-content-unavailable). Its API [does it one by one](https://docs.opensea.io/reference/refresh_nft_metadata), about 30 an hour with a free key.
- To see what OpenSea has: `GET /api/v2/chain/monad/contract/0xd8830709f8527033e03f44217ad093624997e60f/nfts?limit=200` with a free key, three reads for all 421. OpenSea names its copies by the MD5 of the file, so they can be compared with `public/nft/v1` without loading a picture. On 25 December 2026 all 421 pictures and videos were the same.
- OpenSea [advises pictures of 3000 px](https://docs.opensea.io/docs/metadata-standards). Ours are 1000 px, which keeps the site light. The artwork exists in 3000 px, should that ever be wanted.

**Magic Eden** [closed its markets for Ethereum-style chains](https://decrypt.co/359422/magic-eden-pulls-plug-bitcoin-ethereum-doubles-down-solana) in March 2026. Monad is one of those, though the reports don't name it, so there is most likely nothing to change there.

## 3. How it was tested

On a private copy of Monad with throwaway wallets, every one of the 421 read back from the copied chain after each step.

Through the real page:

- the main wallet signed the artwork and three gifts, the second key signed on a phone, the main wallet sent it: all 421 new, only #1 to #3 changed hands, the record right;
- a later gift, signed by the main wallet and the backup key, sent by a visitor: only that one moved;
- 36 gifts, wrong addresses and numbers that don't exist were refused;
- a made-up transaction was refused for the record.

By script (`scripts/nft-rehearse.mjs`, about a minute; its head says how to start the copy):

- the artwork alone changes all 421 and moves nobody's NFT, and holders can still send theirs on;
- the same transaction can't be sent twice; signing and sending the artwork again changes nothing; gifts can't be given twice;
- the first artwork can be put back, and the new one again;
- the most the page allows, 35 gifts and the artwork at once, fits;
- one gift to a contract that takes no NFTs stops the whole transaction, and the page says so before anybody signs.

On Monad's own server, only as a trial that changes nothing: the real transaction goes through with two signatures and is refused without them. Fee: about 0.034 MON for the artwork alone, about 0.061 MON with three gifts, at the price of 25 December 2026.

After the first real signing, which put the same change on the list three times because nothing on the page named the next wallet:

- the page names the next wallet for each of the three keys, and doesn't offer a waiting change again, neither the artwork nor a gift;
- copies are named, before and after the update, and can be taken off.

**The real transaction**, read back from Monad on 25 December 2026: all 421 show the new artwork, every owner is the same as before, 0 MON left the treasury, fee 0.042 MON.

**Is it done, and done right?** `node --import ./scripts/test-hooks.mjs scripts/nft-verify.mjs` answers that at any time, in about a minute: all 421 on the real chain, who holds the gifts, the waiting signatures, the record against the chain, every file on the live site, the front page's portraits. It only reads.
