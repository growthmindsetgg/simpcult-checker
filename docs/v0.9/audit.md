# v0.9.0: internal audit of the shop, sPoints and the billboard

Written 2026-12-24. Prices and rules are in `spoints.md`. The treasury and the DAO have their own audit in `../v0.8/audit.md`.

**What this is:** an internal review, done by AI models. One wrote the code, a
separate one with no part in writing it tried to break it, and every finding was
checked, then fixed and tested or written down below. **It is not an audit by an
outside firm and not a formal proof.**

## Result

- The contract is sound for what it does. It has no owner, no settings and no way to take money out, because it keeps none.
- No way was found to get sPoints or an advert for free, or to be credited twice.
- What the review found in the site's own checks is fixed. What stays is listed under "What remains".

## The contract: `contracts/src/shop/SimpShop.sol`

| | |
| --- | --- |
| Does | Takes a payment, passes all of it to the treasury in the same transaction, writes the event `Bought(buyer, product, ref, amount)` |
| Who can change it | Nobody. The treasury's address is fixed when it is made, and must already have code |
| If the treasury refuses | The whole payment fails and the buyer keeps the MON |
| Address | Worked out from the treasury's address and the contract's code, so the site only ever talks to the right one |
| Gas | About 51,600 for a purchase |

Tests: `contracts/test/SimpShop.t.sol` (8) and `contracts/test/review/ShopReviewTreasury.t.sol` (5, against the real treasury contract).

## What was tried

- Paying nothing, almost nothing, or less than an advert costs.
- Claiming one payment twice, at the same moment, from another wallet, or with another transaction's number.
- A look-alike contract that writes the same event, and several payments inside one transaction.
- Blocks that change after the site has read them, a slow or silent Monad, and pages closed half way.
- A treasury that moves while somebody is paying.
- Holding an NFT only for the quote, and paying after the sale ended.
- Bets with sPoints that win, lose, push, are voided or taken back, and whether any of it reaches a board.
- Adverts with hidden characters, look-alike site names, and links that aren't plain `https`.

## Played through on a private copy of Monad

With throwaway wallets, through the real pages: the treasury launched, the shop opened, sPoints bought at the plain and at the holder's price, an advert paid for, approved, underpaid, refused and noted as returned. 34 rounds across the single-player games and a set of live events were bet with sPoints, and each was compared with the purse before and after. The boards did not move.

Nothing here has run on Monad itself yet. That needs the owner's own signatures.

## What remains

- **`SimpShop.sol` must not be edited once the shop is open.** Its address comes from its code: any change, even to a comment, points the site at a shop that isn't there.
- Never point a test build at the live points database.
- MON forced into the shop without a purchase stays there. The shop has no way to pay it out.
- A payment made straight to the contract, not through the site, is credited at the plain rate.
- If Monad can't be read, the site gives no price instead of a wrong one.
- More than six paid adverts can wait at once. An admin can only approve one when a spot is free.
- Taking an advert down can take 10 to 15 minutes to reach every open page, and the page behind an approved link can change afterwards.
- Follow rewards are paid once per wallet and per X account, on trust: X offers no free way to check a follow.
- The swap at the Dirol ATM happens inside the site, through Dirol's contract. The site rehearses every swap first and asks for exactly the amount typed, but Dirol's contracts were not reviewed.
- Selling points that are played in games may need legal advice in some countries. That was not part of this review.
