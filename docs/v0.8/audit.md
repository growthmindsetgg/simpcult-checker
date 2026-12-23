# v0.8.0: internal audit of the treasury, the DAO and the portal

Written 2026-12-23. The design is in `treasury-and-dao.md`.

**What this is:** an internal review, done by AI models. One wrote the code, a
separate one with no part in writing it tried to break it, and every finding was
checked, fixed and tested. **It is not an audit by an outside firm and not a
formal proof.** If the treasury will hold a lot, have an outside firm look at
`contracts/src/treasury` and `contracts/src/SimpDAO.sol` first.

## Result

- No way was found for a stranger, for a single key, or for the second and backup keys together, to move anything out of the treasury.
- Everything that can be fixed in code is fixed. One finding rated medium stays, because it comes with the voting rule itself: number 4 below. See also "What remains".

## Contracts, round 1

| # | Rated | Found | Now |
| --- | --- | --- | --- |
| 1 | High | One batch signed by the main wallet and one other key could take the agent's protection away | Fixed: every call inside a batch is checked, and the calls that weaken the treasury are refused outright |
| 2 | Medium | The main wallet could "sign" without its key: sent-by, on-chain approval, or its EIP-7702 code answering for it | Fixed: only real key signatures over the exact transaction count |
| 3 | Medium | The treasury could be locked by naming a main wallet that can't sign, by needing three signatures with a dead key, or by an unchecked new agent | Fixed: a new main wallet has to sign that same transaction; the number of signatures is fixed at two; another agent is refused |
| 4 | Medium (design) | Someone with 11 NFTs in 11 wallets can pass a vote alone | Can't be fixed with one vote per wallet. A vote alone moves nothing; documented and covered by a test |
| 5 | Low | Main and second key can remove the backup key and are then "every signer" | Wording corrected: the guarantee is "the main wallet and one other key" |
| 6 | Low | "Carried out" does not prove that anything happened | The site tries every transaction first and compares it with the vote |
| 7 | Low | A passed vote stayed valid for ever | Fixed: 30 days |
| 8 | Low | The NFT mover only knew that one pair of keys worked; the launcher accepted "keep 0" | Fixed: every signer must have signed once; 0 is refused |

## Contracts, round 2 (after those fixes)

The signature rule held. About 64,500 random batches were compared with the real
`MultiSendCallOnly`: the agent and the Safe never disagreed about what was in one.

| # | Rated | Found | Now |
| --- | --- | --- | --- |
| 1 | Medium | A change of signers could leave fewer than two keys that work | Fixed: both keys that signed a transaction must still be signers after it |
| 2 | Low | The NFT mover still worked after the agent was removed | Fixed: it refuses |

These last two fixes were tested, including 3,000 random signer changes, but the
reviewer has not looked at them again.

## The site and the portal

Fifteen findings: three medium, twelve low. All fixed.

- **Medium:** the site believed the Monad node about the treasury's, agent's, DAO's and mover's addresses. It now works them out itself from the settings and the known code.
- **Medium:** a transaction that marks a vote as carried out was not compared with that vote. Now it is, and a difference shows in red to everyone who signs.
- **Medium:** only the newest 30 proposals were searched for passed votes. Now all that can still be carried out are.
- **Low:** artwork addresses that would break every image; invisible and right-to-left characters in titles; unknown tokens; replaced and slow transactions; the wallet changing halfway; upper and lower case in links; old saved settings; a full key link; the same vote signed twice; tokens that answer "no" without failing; one window closing another.

By design, a signer can fill or empty the list of waiting signatures. It holds no
power: a transaction without both signatures does nothing.

## Tried on a copy of the real chain

A local copy of Monad mainnet (with the real NFT contract, the real 130 NFTs and
the real Safe contracts), test keys, and the real pages at phone, sideways and
desktop sizes.

**The whole move:** all eight portal steps, twice: once while building, and again
from zero on a fresh copy after the last fix. Ownership moved, the main wallet
lost its right to change the artwork, 80 NFTs moved and exactly the 50 marked
ones stayed, the funds moved, the mover's permission was gone afterwards. The
attacks below were repeated on that second treasury too.

One thing looked like a fault and wasn't: a sent transaction once stayed on
"Waiting for Monad". The local copy only makes a block when something is sent,
and the page looks again with each new block. Monad makes them all the time. If a
transaction ever does take longer than two minutes, the page says so and links it.

**The vote:**

| Tried | Result |
| --- | --- |
| Create a proposal or vote with a wallet without an NFT | refused |
| Vote with an NFT that arrived after the vote opened | refused |
| 10 votes, all For | fails |
| 11 votes, all For | passes |
| A tie | fails |
| A passed vote, more than 30 days later | no longer counts, can't be marked |
| Carry out a passed payment | needs the main wallet and one other key |

**Attacks on the treasury:**

| Signed by | Tried | Result |
| --- | --- | --- |
| main + second, main + backup | a payment | goes through, as it should |
| second + backup | MON, an NFT, the NFT contract | refused by the agent |
| main alone, second alone, nobody | a payment | refused by the Safe |
| main twice, main + stranger, signatures of another payment | a payment | refused |
| "the sender counts as a signature" | a payment | refused |
| main + second | another agent, a module, one signature instead of two, another handler, on-chain approval | refused |
| main + second | removing the agent, removing the main wallet | refused |
| second + backup | making the backup key the main wallet | refused |
| main + second | a gas refund that drains, foreign code, a broken batch | refused |
| main wallet, directly | moving the treasury's NFTs, changing the artwork, renaming itself at the agent, marking votes | refused |

**Keys:** the second key was swapped with the backup key's help, the backup key
became the main wallet, and the old main wallet was removed. After each step two
working keys were left.

## Tests in the repo

| What | Tests |
| --- | --- |
| Treasury contracts (`contracts/test/SimpTreasury.t.sol`) | 38 |
| Attacks (`contracts/test/TreasuryAttacks.t.sol`) | 20 |
| DAO (`contracts/test/SimpDAO.t.sol`) | 21 |
| The whole move on a copy of mainnet (`contracts/test/fork/TreasuryFork.t.sol`) | 1 |
| What the pages show and sign (`src/lib/treasury`, `src/lib/server`) | 22 |

## What remains

- **The main wallet's key is a single point of loss.** Lost means locked, for good. Stolen is not enough to move anything.
- The two keys only help if they are really apart: another device, another secret phrase, another place.
- Whoever has 11 NFTs in 11 wallets can pass a vote. The two signers decide whether it is carried out.
- After the agent is removed (every signer has to agree) the treasury is a plain Safe, where any two keys are enough.

## Not checked

- Safe's own code beyond the parts used here. It is the official v1.4.1, byte for byte the same as on Ethereum.
- Real hardware wallets, real phones, and Safari.
- Monad's rule that a wallet keeps 10 MON is not part of the local copy. The portal keeps to it by asking to leave at least 11.
- The transactions on the real chain. They need the owner's own signatures.
