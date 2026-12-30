## Foundry

**Foundry is a blazing fast, portable and modular toolkit for Ethereum application development written in Rust.**

Foundry consists of:

- **Forge**: Ethereum testing framework (like Truffle, Hardhat and DappTools).
- **Cast**: Swiss army knife for interacting with EVM smart contracts, sending transactions and getting chain data.
- **Anvil**: Local Ethereum node, akin to Ganache, Hardhat Network.
- **Chisel**: Fast, utilitarian, and verbose solidity REPL.

## Documentation

https://book.getfoundry.sh/

## Usage

### Build

```shell
$ forge build
```

### Test

```shell
$ forge test
```

### Format

```shell
$ forge fmt
```

### Gas Snapshots

```shell
$ forge snapshot
```

### Anvil

```shell
$ anvil
```

### Deploy

```shell
$ cast wallet import <name> --interactive    # once: asks for the key and a password, and keeps it encrypted
$ forge script script/Counter.s.sol:CounterScript --rpc-url <your_rpc_url> --account <name>
```

### Cast

```shell
$ cast <subcommand>
```

### Help

```shell
$ forge --help
$ anvil --help
$ cast --help
```

## Staking contracts

Two custody-only staking contracts let holders lock real assets so the website can credit game points **off-chain**. The chain only holds the assets and records who staked what and when. Points are computed off-chain from the events (`Staked`, `Unstaked`, `GameSet`, all with a `timestamp` field) and the views.

**`src/SimpNftStaking.sol`** stakes ERC-721 tokens from a fixed list of collections (set in the constructor): Chog Genesis, skrumpeys, r3tards and The 10k Squad.
- Immutable: no owner, admin, pause, proxy or upgrade. Only the recorded staker can take a token out, at any time, with no lock and no fee.
- `stake(collection, ids, game)` (game 0, 1 or 2) records `(staker, since, game)` and pulls each token from the caller with `safeTransferFrom`. Before pulling, it checks `ownerOf(id) == msg.sender` itself (`NotTokenOwner`), so only the owner can stake a token even if a collection is lax about `from`. An approved operator cannot stake for the owner.
- `unstake`, `unstakeTo(recipient)` and `setGame` are staker-only. Batches are all-or-nothing.
- `setGame` restarts `since` at the switch, so staked time always belongs to the game the token is in now.
- Views: `stakeOf(collection, id)`, `stakedCount(staker)`, `stakedCountIn(collection, staker)` and `collections()`.
- **Unsolicited transfers:** `onERC721Received` only accepts a token while the contract's own `stake` is pulling it from an allowed collection, so any other `safeTransferFrom` to it reverts and the sender keeps the token. No contract can refuse a plain `transferFrom`, so a token sent that way is never credited to anyone (the owner check blocks it from being claimed later) and is **stuck forever**, because nothing can rescue it.
- **Contract stakers** that cannot receive ERC-721s can use `unstakeTo(collection, ids, recipient)`.

**`src/SimpTokenStaking.sol`** stakes one ERC-20 per deployment (one each for CHOG, MONCOCK and MOLANDAK): `constructor(token, entryAmount)`, where `entryAmount = 1,000,000 × 10^decimals` is passed in. The deploy script should check it against `decimals()`, because a wrong value is permanent.
- Immutable: no owner, admin or rescue function.
- `unstake(amount)` and `unstakeTo(amount, recipient)` work any time, for any amount up to your own stake. `unstakeTo` is the escape route if the token ever blocks transfers to the staker's address; a recipient of zero reverts.
- `stake` credits the balance the contract actually received, under a reentrancy guard, so fee-on-transfer tokens cannot inflate a stake. Calls are SafeERC20-style, so tokens that return no bool work.
- Tokens sent directly with `transfer` are not credited. The exception is a hook (ERC-777-style) token: tokens a staker pushes in during its own `stake` are credited to that staker, so `received` can exceed `requested`.
- `entries(a) = stakedOf(a) / entryAmount`, which can be more than 1.
- `entrySeconds(a)` is the running total of whole entries × seconds held. It updates on every stake and unstake, so a top-up only counts from the moment it lands. Borrowing 99 entries for one block earns one block of 100 entries, not the whole holding period.
- `since(a)` is the time `a`'s stake last went from below `entryAmount` to at or above it. It stays the same while the stake remains at or above `entryAmount`, and resets to 0 when the stake drops below. It is informational only: **do not compute points from `entries × (now − since)`**.
- **No balance check on unstake, by design:** `unstake` must never be able to revert forever. The cost is that a token whose `transfer` returns true but moves nothing would debit a stake without paying out.
- **Not supported:** rebasing or reflection tokens (a negative rebase leaves the last staker short; a positive rebase leaves surplus stuck), tokens that silently no-op on transfer, and tokens that take an extra fee from the sender on outgoing transfers.

**Indexer guidance (off-chain points):**
- **Tokens:** credit the change in `entrySeconds(a)` between two points in time, or integrate `floor(newStake / entryAmount)` over consecutive `Staked`/`Unstaked` timestamps. Use `received` and `newStake`, never `requested`.
- **NFTs:** credit per-game time from `since` and the `GameSet` / `Unstaked` events. Each `GameSet` closes the old game's interval and opens the new one.
- **Logs:** only read logs emitted by the deployed contract addresses, because other contracts can emit identical events. Order them by (block, logIndex), and apply finalized blocks only.
- **Never award points from a single view sample.** Same-block stake and unstake gives zero duration, so flash loans earn nothing.
- **Custody check:** periodically confirm `ownerOf(id) == staking` for staked NFTs. A non-standard collection that does not clear per-token approvals could let a stale approval pull a token out, leaving a ghost record.

**Trust assumptions and open items before deploying:**
- The allowed NFT collections and the staked ERC-20s must be honest, standard token contracts. A malicious or admin-controlled token can always move or freeze its own balances, so these contracts' "no admin" guarantees are no stronger than the assets'.
- Before deploying, vet each real address:
  - upgradeable proxies;
  - pause, blacklist or admin transfer and burn functions;
  - ERC721-C transfer validators and operator filters;
  - per-token approvals that are not cleared on transfer;
  - rebasing or reflection;
  - memecoin max-wallet, max-tx, cooldown or anti-bot rules. A max-wallet rule applied to the staking contract would cap total staking; ask for it to be exempted if the token allows.
- If a token pauses or blacklists the staking contract itself, nobody can withdraw until that is lifted. The records survive.
- Test each real collection's `safeTransferFrom` / receiver flow on a local fork. Done on 2026-12-30 with `test/fork/StakingFork.t.sol`: Chog Genesis, skrumpeys, r3tards, CHOG, MONCOCK and MOLANDAK all go in and come out.
- **The 10k Squad needs its team's approval first.** The collection asks an ERC721-C transfer validator (`0x721C008fdff27BF06E7E123956E2Fe03B63342e3`), which refuses contracts the team has not listed (`CreatorTokenTransferValidator__CallerOrFromMustBeWhitelisted`). Staking is refused until the staking contract is listed. It must also stay listed: `unstake` asks the same validator, so a stake would be stuck while the listing is withdrawn.

**Tests:**
- `test/SimpNftStaking.t.sol` and `test/SimpTokenStaking.t.sol` use their own mocks: fee-on-transfer, no-return, return-false, ERC-777-style hooks, and reentrant receivers. They include seeded stateful-fuzz accounting checks, including `entrySeconds` checked against an independently integrated model.
- `test/*StakingRegression.t.sol` turn the adversarial review's findings into tests. `test_Regression_*` prove a fix; `test_KnownLimitation_*` pin the documented behaviour with unsupported tokens.
- The treasury and the DAO have their own tests, design and audit notes: see `docs/v0.8`.
- `lib/` (OpenZeppelin, forge-std) is not vendored; the root README has the command that fetches it. Then:

```shell
forge test --no-match-path "test/fork/*"
forge test --match-path "test/fork/TreasuryFork*" --fork-url https://rpc.monad.xyz -vv
# each holder: any wallet with at least 1M of that token
CHOG_HOLDER=0x.. MONCOCK_HOLDER=0x.. MOLANDAK_HOLDER=0x.. forge test --match-path "test/fork/StakingFork*" --fork-url https://rpc.monad.xyz
```

**Status: nothing has been deployed and nothing has been audited.** Get an independent external audit before these contracts hold real assets.
