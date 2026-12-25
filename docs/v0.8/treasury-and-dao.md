# v0.8.0: treasury wallet, agent contract and DAO

This is the design the contracts in `contracts/src/treasury` and
`contracts/src/SimpDAO.sol` follow. Read `audit.md` next to it for what was
attacked and what was found.

## The idea in five lines

1. The **treasury** is the new wallet. It is an official Safe v1.4.1, not code we invented.
2. It opens with **two signatures**. One of them must **always** be the main wallet.
3. The other is a **second key** the owner makes in their own wallet app, or a **backup key** kept somewhere else.
4. The **agent contract** (`SimpTreasuryGuard`) sits on the treasury and checks every transaction. Nobody owns it. It only comes off when **every** current signer signs for that, the main wallet included, and the site has no button for it.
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
| Add, swap or remove a second or backup key | main wallet + one other key; both of them stay signers |
| Make another wallet the main one | the old main wallet + the new one, see "Changing who signs" |
| Take the agent off the treasury | **every** current signer, in a transaction that does nothing else. It is final, and the site doesn't offer it |
| Create a proposal or vote | any wallet holding a Simp Cult NFT, except the treasury |
| Mark a passed vote as carried out | the treasury (two signatures) |
| Change the DAO's rules | nobody; a new DAO contract would have to be deployed |

If the **main wallet's key is lost**, the treasury is locked for good. That is
the direct result of "the main wallet must always sign", and it is the same
risk the project carries today. Back that key up first. Without a backup key,
losing the second key locks the treasury too, so make one.

## The contracts

| Contract | Job | Owner or admin |
| --- | --- | --- |
| Safe v1.4.1 proxy (official) | the treasury | its signers |
| `SimpTreasuryGuard` | the agent: main wallet must sign, no back doors | none |
| `SimpTreasuryHandler` | lets the treasury receive NFTs; deliberately cannot approve signatures | none |
| `SimpTreasurySetup` | installs the agent while the Safe is being born; useless afterwards | none |
| `SimpDAO` | proposals and votes | none |
| `SimpPolls` | votes with your own answers (since v0.9.7) | none |
| `SimpNftMover` | moves the main wallet's NFTs to the treasury and nowhere else, keeps 50 | none |
| `SimpTreasuryLauncher` | creates all of the above in one transaction and checks the result | none |

### What the agent checks before every treasury transaction

- The first two signatures (the ones the Safe counts) come from two different signers, and one of them is the main wallet. Extra signatures glued on the end are ignored, as the Safe ignores them.
- Each one is a **real key signature over this exact transaction**, the readable kind a wallet can show. The Safe would also accept "sent by this signer", "approved on-chain earlier", a contract's word, and a signature over a bare hash. None of those count here, because with EIP-7702 a wallet's code can give the first three without its key. So signers have to be plain wallets, not contracts.
- No `delegatecall`, except to Safe's own `MultiSendCallOnly` (needed for batches; it can only make plain calls). A batch has to be laid out in the one normal way, and every call in it is checked like a single one.
- Calls to the treasury itself: only add, swap or remove a signer, or an empty call (used to test a key). Changing the number of signatures, adding a module, another fallback handler, another agent and on-chain approvals are always refused.
- Calls to the agent: only `setMainWallet`, and only to the wallet that signed that same transaction next to the current main wallet.
- All gas and refund fields are zero. So the treasury can't be drained through "refunds", and a transaction works completely or changes nothing.
- No treasury transaction inside another one.

### What it checks after every treasury transaction

- Exactly two signatures are still needed.
- **Both keys that signed it are still signers**, and the main wallet is one of them. So a change of signers can never leave the treasury with a key nobody has tried.
- No modules (a module could move funds with no signature at all).
- The fallback handler is still ours.
- The agent is still installed. The one exception is its removal: `setGuard(0)` on its own, signed by every current signer. That is the way out if it ever has a fault. It can't be put back afterwards, so nobody can be made to trust a protection that was off for a while.

### Changing who signs

The treasury page (`/treasury`, "Change who signs") builds each of these. They
take more than one step because both signers of a change stay signers.

| Change | Steps |
| --- | --- |
| A lost second or backup key, with three signers | one: main + the other remaining key swap it |
| A second key, without a backup key | two: main + second add the new key, then main + new key remove the old one |
| A new main wallet | three: add it as a signer; the old main wallet + the new one make it the main wallet; the new main wallet + another signer remove the old one |

### What the NFT mover checks

`SimpNftMover` can only be called by the main wallet, and only sends to the
treasury. It refuses until **every** current signer has signed one treasury
transaction, so no NFT goes to a treasury with a key that doesn't work. It
refuses if the agent was taken off, and unless exactly the expected number (at
least 50) stays behind.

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
- **Passed** means at least **11 votes** and **more than half** of them For. A tie fails: 6 For and 6 Against does not pass.
- A passed vote has to be carried out within **30 days** after voting ends. After that it no longer counts.
- The proposer can cancel only while nobody has voted.
- The treasury itself cannot propose or vote.

A proposal is either a plain decision, or one of four treasury actions written
in a form people can read: send MON, send a token, send an NFT, or change the
artwork address. There is no "run any code" option. When a vote passes, the
treasury page offers that exact action to the signers, who carry it out in one
batch together with `markExecuted`. If a batch marks a vote and does something
else than the vote decided, the page says so in red to everyone who signs.

### Votes with your own answers

`SimpDAO` only knows For and Against. `SimpPolls` stands next to it for
decisions with other answers. It reads the DAO for everything they share.

- Any holder can open one, with 2 to 100 answers of their own, up to 100 bytes each. The number is capped because every answer is stored on Monad and has to be read back in one go.
- Same voters and same limits as the DAO: one wallet one vote, an NFT held since before the vote opened, 3 days, one opened a day (counted apart from the DAO's own proposals), cancel only while nobody has voted.
- **Decided** means at least **11 votes** and one answer with more votes than any other. A tie at the top decides nothing.
- The contract takes any text as an answer. The site always puts the real number in front of it, so answers made to look alike can be told apart.
- It is a record of what holders want. It holds nothing, can't touch the treasury, and has no payment attached.

It has one possible address per DAO, worked out from its code. Any wallet can put
it there once, on `/dao/setup`; the site notices by itself. After that
`contracts/src/SimpPolls.sol` must not change, or the site would look at another
address (`src/lib/__tests__/polls.test.ts` watches that).

### Who is offered what

The "New proposal" window offers **Send MON, Send a token and Send an NFT** only
to the treasury's key owners and the site admin. Everyone else can open a
decision or a change of the artwork. This is a choice of the site, not a rule of
the DAO contract, which can't be changed: a holder who calls it directly can still
open a proposal to send something. A vote alone never moves anything. That always
takes the main wallet and a second key.

### Known limits

- **Someone with 11 NFTs in 11 wallets can pass a vote alone.** One-wallet-one-vote cannot prevent that without identity checks, and it is true for the 50 kept NFTs as well. The two signatures are what protects the treasury, not the vote.
- The two signers can act without a vote, and can decline to carry out a passed one. The DAO is a public record and a mandate, not a lock on the treasury.
- "Carried out" is the treasury's own statement, made in the same batch as the action. The contract doesn't compare the two; the treasury page does, before anyone signs.
- The main wallet and the second key together can remove the backup key, and are then "every signer". The guarantee is always "the main wallet and one other key", never three.
- Anyone can create a second Safe with the same signers and a similar agent. It is not ours and nothing sent to it is safe. The real treasury is the one that owns the NFT contract; the site reads it from there.
- Paying MON to the treasury takes a little more gas than paying a normal wallet: about 41,000 instead of 21,000. Wallets work that out by themselves. Code that sends MON must never fix it at 21,000. Some old contracts pay with a very small gas allowance (2,300) and can't pay a Safe at all.
- Once the agent has been taken off, the site no longer calls the Safe our treasury: `/treasury` and `/dao` show it as not set up, and code that asks for the treasury address gets none. That is on purpose, because the main wallet isn't needed for payments any more. The Safe still holds everything and still owns the NFT contract, and its page still opens with the setup link (`/treasury?launcher=…`), where the missing agent is shown in red.
- NFTs that are staked can't vote.
- The owner of the NFT contract can still raise its maximum supply and change the artwork: neither is locked in that contract. After the move that is the treasury, with two signatures.

## Setting it up: the portal

Everything happens on `/treasury/setup`, with the main wallet connected. The page
isn't linked from the site. Before a wallet opens, each step is tried on the live
chain and shown in plain words. Keys never leave the wallets they are in: the
site only ever sees addresses and signatures.

1. **Connect the main wallet.** The page knows which one it is: the current owner of the NFT contract.
2. **Add the second key and a backup key.** Make each in a wallet app on another device, with its **own secret phrase** (not a second account of the same phrase). Open the link the page shows on that device and sign there. This costs nothing and proves that the key works.
3. **Create the treasury.** One transaction, about 0.6 MON.
4. **Try every key.** The treasury sends itself nothing, once with each key. Nothing else unlocks until all of them worked. Signing is free, so the second and the backup key never need MON. The main wallet sends, and pays the small fee.
5. **Move the NFT contract.** Its one owner holds the metadata and image rights too, so this moves all of it. This contract changes owner in a single step, there is no "accept" on the other side. That is why every key is tried first.
6. **Bring in the money from another wallet.** The main wallet's own MON and tokens stay with its owner; the page never offers to move them. Connect the other wallet and the page lists all it holds: MON, tokens, Simp Cult NFTs. The wallet is asked once for each, MON last, because everything else needs it for fees. What a token's own contract refuses is skipped. Tokens that are not on Monad's list start unticked. **NFTs of other collections are never sent.** Whoever wants to can first send 1 MON and one NFT in from the main wallet, and take them out again with two signatures.
   - Monad lets a plain wallet go to almost zero, if it has sent nothing in the last three blocks. The page waits for that. A wallet with a smart account switched on (EIP-7702) has to keep 10 MON.
   - Which tokens a wallet has comes from Monad's public server `rpc2.monad.xyz`. It is only a hint where to look: the balances are read from the chain, and a missing token can be added by its address.
7. **Move the NFTs, keep 50 or 5.** Pick the ones that stay, allow the mover, move the rest in one transaction, take the permission back. The treasury's own mover has the 50 built in. To keep only 5, the main wallet first creates a second mover, the same contract with 5 instead of 50 (`src/lib/treasury/mover.ts`). This also works later, when 80 have already moved.
8. **Final check.** Everything is read from the chain again.

Afterwards:

- On OpenSea, only the owner can edit creator earnings. Add the main wallet as a collaborator before step 5 to keep editing the banner, text and links with it.
- The 6.9% royalty still goes to the main wallet, until the treasury changes it with `setDefaultRoyalty`.
- NFTs of other collections in the main wallet stay there.

### What goes with the NFT contract

Read from the live contract on 2026-12-24. It is a small fixed copy of a public
mint contract. It can't be upgraded, and every setting in it belongs to its
**one** owner, so `transferOwnership` moves every right in one go: metadata and
images, supply, mint lists, royalty settings and the owner's share of mint money.
No mint money was waiting in it that day (its balance and `ownerBalance()` were
both 0). If anything is ever paid out of it later, the owner's share goes to
whoever owns the contract then: the treasury.

### Trying the whole move without touching Monad

`contracts/test/fork/rehearse.mjs` does all of the above on a private copy of
Monad, with the site's own code, made-up keys and the live NFT contract. It takes
about a minute, needs Foundry, and sends nothing to the real chain:

```
node --import ./scripts/test-hooks.mjs contracts/test/fork/rehearse.mjs
node --import ./scripts/test-hooks.mjs contracts/test/fork/rehearse-polls.mjs   # votes with your own answers
```

## For other code: where is the treasury?

`(await currentLaunch())?.treasury` from `src/lib/server/treasury.ts`. It is
`undefined` until step 5 is done, and it can throw when Monad doesn't answer. Treat
both as "no treasury right now" and never fall back to a fixed address.

## Addresses (Monad, chain 143)

| What | Address |
| --- | --- |
| NFT contract | `0xd8830709f8527033e03f44217ad093624997e60f` |
| Main wallet (its owner until 2026-12-24) | `0xbb4d7477A43E26328cF4Cb811dCD6d03e6965786` |
| Safe v1.4.1 L2 (official) | `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762` |
| Safe proxy factory (official) | `0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67` |
| MultiSendCallOnly (official) | `0x9641d764fc13c8B624c04430C7356C1C7C8102e2` |
| CREATE2 deployer | `0x4e59b44847b379578588920cA78FbF26c0B4956C` |
| **Treasury** (owns the NFT contract since 2026-12-24) | `0xc77B48977f90BffF1dd2Be4Daab4bff2C0A0aCf9` |
| Agent (guard) | `0x3F3B4489Fef8378d02E4D3dFEC28C9d777Eab61A` |
| DAO | `0x66d1ABE82501C7C1d07D51D4E490bb56587ffd80` |
| NFT mover | `0x78AAD2D8EAb2E995D3cc56601024d3f211EE3083` |
| Launcher | `0xc448B7eEc8448837F47aa251deb14e3Cf6E1D8C9` |

The last five were made by one transaction of the main wallet on 2026-12-24. All
three keys signed a test there before the NFT contract moved in. The final check
and `/treasury` ("The contracts") show the same addresses. The site needs no
setting for them: it reads the NFT contract's owner, and from there the agent,
the launcher and the DAO.

Votes with your own answers have their one possible address at
`0x4B3cCeF828e0066b59f6fe6E1520df2ec4EfceF9`, worked out from the DAO's.
`/dao/setup` says whether it is on Monad yet.

## Later, not in this version

- **v0.8.5:** replacing the images of all NFTs. Built in v0.9.12: [the NFT update](../v0.9/treasury-value-and-nft-update.md).
- The **50 NFTs** left in the main wallet are for KOLs. Handing them out is not part of this build.
