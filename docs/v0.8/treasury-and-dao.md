# v0.8.0: treasury wallet, agent contract and DAO

This is the design the contracts in `contracts/src/treasury` and
`contracts/src/SimpDAO.sol` follow. Read `audit.md` next to it for what was
attacked and what was found.

## The idea in five lines

1. The **treasury** is the new wallet. It is an official Safe v1.4.1, not code we invented.
2. It opens with **two signatures**. One of them must **always** be the main wallet.
3. The other is a **second key** the owner makes in their own wallet app, or a **backup key** kept somewhere else.
4. The **agent contract** (`SimpTreasuryGuard`) sits on the treasury and checks every transaction. Nobody owns it and nobody can switch it off with one or two keys out of three.
5. The **DAO** records what holders decide. It never holds money and never moves any.

## Who can do what

| Holding only…                     | Can move treasury assets? |
| --------------------------------- | ------------------------- |
| the main wallet                   | No, one signature short   |
| the second key                    | No                        |
| the backup key                    | No                        |
| second key **and** backup key     | No, the agent needs the main wallet |
| main wallet + second key          | Yes                       |
| main wallet + backup key          | Yes                       |
| a passed vote, no signatures      | No                        |
| the website, its server, its database | No, they hold no keys |

| Job | Who can do it after the move |
| --- | --- |
| Own the NFT contract, change metadata and images (`setBaseURI`) | the treasury (two signatures) |
| Send MON, tokens or NFTs from the treasury | the treasury (two signatures) |
| Replace a lost second or backup key | main wallet + the other key |
| Replace the main wallet as a signer | the old main wallet + one other key, in one batch |
| Take the agent off the treasury | **every** key, after raising the threshold to all of them |
| Create a proposal or vote | any wallet holding a Simp Cult NFT, except the treasury |
| Mark a passed vote as carried out | the treasury (two signatures) |
| Change the DAO's rules | nobody; a new DAO contract would have to be deployed |

If the **main wallet's key is lost**, the treasury is locked for good. That is
the direct result of "the main wallet must always sign", and it is the same
risk the project carries today. Back that key up first.

## The contracts

| Contract | Job | Owner or admin |
| --- | --- | --- |
| Safe v1.4.1 proxy (official) | the treasury | its signers |
| `SimpTreasuryGuard` | the agent: main wallet must sign, no back doors | none |
| `SimpTreasuryHandler` | lets the treasury receive NFTs; deliberately cannot approve signatures | none |
| `SimpTreasurySetup` | installs the agent while the Safe is being born; useless afterwards | none |
| `SimpDAO` | proposals and votes | none |
| `SimpNftMover` | moves the main wallet's NFTs to the treasury and nowhere else, keeps 50 | none |
| `SimpTreasuryLauncher` | creates all of the above in one transaction and checks the result | none |

### What the agent checks before every treasury transaction

- The main wallet is one of the signatures the Safe really counted. Extra signatures glued on the end are ignored, as the Safe ignores them.
- No `delegatecall`, except to Safe's own `MultiSendCallOnly` (needed for batches; it can only make plain calls).
- No gas refunds (`gasPrice` 0) and no "failed but nonce used" transactions (`safeTxGas` 0). A treasury transaction works completely or changes nothing.
- No treasury transaction inside another one.

### What it checks after every treasury transaction

- At least two signatures are still needed, and the main wallet is still a signer.
- No modules (a module could move funds with no signature at all).
- The fallback handler is still ours.
- The agent is still installed. The one exception: if every key signed, the agent may be replaced or removed. That is the way out if it ever has a fault.

### Why the treasury cannot approve signatures (ERC-1271)

A normal Safe can sign off-chain messages, such as token permits and marketplace
orders, with any two keys. The agent does not see those. If they were on, the
second and backup keys together could sell or permit away assets without the main
wallet. So the handler leaves that function out.

## The DAO rules

- Only a wallet holding at least one Simp Cult NFT can propose or vote.
- One wallet, one vote. More NFTs do not add votes.
- The NFT used to vote must have been in the wallet **before the proposal opened**. Passing one NFT around does not create extra votes.
- For or Against. A vote is final.
- Voting lasts 3 days. A wallet, and an NFT, can open one proposal a day.
- **Passed** means at least **11 votes** and **more than half** of them For. 11 votes split 5.5/5.5 cannot happen; 12 votes split 6–6 fails.
- The proposer can cancel only while nobody has voted.
- The treasury itself cannot propose or vote.

A proposal is either a plain decision, or one of four treasury actions written
in a form people can read: send MON, send a token, send an NFT, or change the
artwork address. There is no "run any code" option. When a vote passes, the
treasury page offers that exact action to the signers, who carry it out in one
batch together with `markExecuted`.

### Known limits

- One person can spread NFTs over several wallets before a proposal opens and vote with each. One-wallet-one-vote cannot prevent that without identity checks. Quorum, the before-it-opened rule and the two signatures limit the damage.
- The two signers can act without a vote, and can decline to carry out a passed one. The DAO is a public record and a mandate, not a lock on the treasury.
- "Carried out" is the treasury's own statement, made in the same batch as the action.

## Later, not in this version

- **v0.8.5:** replacing the images of all NFTs.
- The **50 NFTs** left in the main wallet are for KOLs. Handing them out is not part of this build.
