# v0.8.0: internal audit of the treasury, the DAO and the portal

Written 2026-12-23, looked at again on 2026-12-24. The design is in `treasury-and-dao.md`.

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

These last two fixes were tested, including 3,000 random signer changes. The
reviewer of that round had not looked at them again; the second look below did.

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

## Second look, 2026-12-24

Still an internal review by AI models, not an outside audit. All contracts, the
code that builds and checks their transactions, the pages and the API routes were
read again from the start, and the whole move was rehearsed once more on a fresh
copy of Monad, this time from a script anyone can run
(`contracts/test/fork/rehearse.mjs`).

A separate reviewer with no part in the work attacked the contracts again, with 23
tests of its own: odd signatures, odd batches compared with what Safe's real batch
contract does, random signer changes, calls back into the treasury, too little gas,
a stranger creating the treasury first, and one NFT voting twice. **It found no way
to take anything, to get around the main wallet or to lock the treasury.**

| # | Rated | Found | Now |
| --- | --- | --- | --- |
| 1 | Low | The main wallet and the second key can take the agent off without the backup key: first they remove the backup key, then "every signer" is the two of them | Known since round 1 (number 5 there) and written down. Those two can already send everything, so it gives them nothing new, and forbidding it would also forbid replacing a lost key. One sentence below still said it too strongly and is corrected |
| 2 | Tests | The agent was weakened on purpose to see whether the tests notice. One weakening got through: accepting a batch whose real list is hidden inside a harmless call. The agent itself always refused it | A test for it was added (`test_NoSecondListInsideACall`), and the shared batch helper now signs with a pair that can really send. Five weakened agents were tried after that, and all five are caught |

| Tried on the copy, with the live NFT contract and the 130 real NFTs | Result |
| --- | --- |
| The new treasury is created where the site said it would be | yes |
| Moving NFTs before every key has been tried | refused |
| 80 NFTs move | exactly 50 stay, and the mover's permission is gone afterwards |
| The main wallet alone, the second key alone, the backup key alone, one key twice, second + backup: MON, an NFT, the artwork, the NFT contract | all refused |
| The same wallets calling the NFT contract or the agent directly | all refused |
| The second or the backup key, with the main wallet only named as the sender instead of signing | refused |
| Main + second, main + backup | goes through, as it should |
| Someone unknown pays MON to the treasury | arrives, with the normal gas estimate |
| 11 real holders vote | passes; a second vote from one of them and a vote without an NFT are refused |

The contract code the site sends was built again from the source and is the same,
byte for byte.

The six tests that try random signatures, batches, signer changes and vote counts
were run 20,000 times each, 120,000 tries in all. Every one held.

## Tests in the repo

| What | Tests |
| --- | --- |
| Treasury contracts (`contracts/test/SimpTreasury.t.sol`) | 38 |
| Attacks (`contracts/test/TreasuryAttacks.t.sol`) | 21 |
| DAO (`contracts/test/SimpDAO.t.sol`) | 21 |
| The whole move, and every wallet that tries it alone, on a copy of mainnet (`contracts/test/fork/TreasuryFork.t.sol`) | 3 |
| What the pages show and sign (`src/lib/treasury`, `src/lib/server`) | 22 |

Plus the rehearsal, `contracts/test/fork/rehearse.mjs`: the same move and a vote,
done by the site's own code instead of by a contract test.

## What remains

- **The main wallet's key is a single point of loss.** Lost means locked, for good. Stolen is not enough to move anything.
- The two keys only help if they are really apart: another device, another secret phrase, another place.
- Whoever has 11 NFTs in 11 wallets can pass a vote. The two signers decide whether it is carried out.
- After the agent is removed the treasury is a plain Safe, where any two keys are enough. Every signer at that moment has to agree, but the main wallet and one other key can first remove the third.
- Anyone can send in a transaction that has both signatures, and picks the gas for it. If a contract that is being called hides its own failure, the transaction can count as done without having done everything. Payments and batches the site builds are all or nothing.
- "Carried out" and "done" are not proof that a token arrived: a few old tokens answer "no" without failing. The site tries every transaction first; look at the balance afterwards too.

## Not checked

- Safe's own code beyond the parts used here. It is the official v1.4.1, byte for byte the same as on Ethereum.
- Real hardware wallets, real phones, and Safari.
- The program Monad runs in the main wallet (its EIP-7702 delegation). The agent never takes that program's word for a signature.
- Monad's rule that a wallet keeps 10 MON is not part of the local copy. The portal keeps to it by asking to leave at least 11.
- The transactions on the real chain. They need the owner's own signatures.
