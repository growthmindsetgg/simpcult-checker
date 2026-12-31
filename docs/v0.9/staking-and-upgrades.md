# Staking for audit, and the v0.9.50 upgrades

**Staking is not live.** Its status on the site is "under audit and control check – coming soon", the
contracts are not deployed and nothing external has been audited. Everything else here is live.
`/stake` explains all of it to players: what counts, how animals earn, the steps, the risks, what has to
happen before it opens, and the request to each project. Its numbers come from the constants below.

## Staking rules

| Stake | Gives |
|---|---|
| 1 Chog Genesis NFT, or 1,000,000 CHOG | one animal in the Chog Fight |
| 1,000,000 MOLANDAK | one animal in the Molandak Derby |
| 1,000,000 MONCOCK | one animal in the Moncock Fight |
| 1 r3tards, skrumpeys or The 10k Squad NFT | +40 slot spins a day (90, not 50) and no hourly limit; once per wallet |

- **Taking back:** any time, in one transaction, by the wallet that staked and nobody else. The contracts
  have no owner, admin, pause, fee, lock or upgrade.
- **Animals** play by themselves while they are sent in. Each game has a staked round every three hours
  (one live round in 30, at six minutes a round).
  The house puts 10,000 to 25,000 points on it, always shown as the house's. If a staked animal's runner
  wins, its owner gets 5,000 to 20,000 of them. A loss costs nothing.
- **Energy:** a run costs 25 of 100, an hour gives back 5. A tired animal gets the long shots and a
  smaller part of the stake.
- **Ceiling:** 100,000 points a day in each game. Points come from the fixed supply and none are made.
- Staked animals take runners that were in the round anyway. They never change a lineup, its odds or a winner.

Constants: `STABLE` in `src/lib/staking/rules.ts`, `EXTRA_SPINS` and `FIGHTER_TOKEN_STAKE` in
`src/lib/staking/config.ts`.

## How a stake is verified

1. The wallet signs in, then stakes from the same wallet.
2. The server asks our contract, not the wallet: `stakeOf(collection, id)` for an NFT, `stakedOf(wallet)`
   for tokens (one animal per whole 1,000,000). Holding an asset is not enough, so one NFT can't count
   for two wallets.
3. It asks again when a staked round is counted and before extra spins are given.
4. If Monad can't be read, nothing is granted and nothing is paid until it can.
5. A round has one winner and its reward is written once per round, so counting a round again pays nothing more.

| What | Where |
|---|---|
| Contracts | `contracts/src/SimpNftStaking.sol`, `contracts/src/SimpTokenStaking.sol` |
| Assumptions and open items | `contracts/README.md`, "Staking contracts" |
| Asset addresses, and lookalikes refused | `src/lib/staking/config.ts` |
| Chain reads | `src/lib/staking/chain.ts` |
| Rounds, energy, rewards | `src/lib/staking/rules.ts`, `src/lib/staking/stable.ts` |
| Tests | `src/lib/staking/__tests__`, `contracts/test/*Staking*`, `contracts/test/fork/StakingFork.t.sol` |

## Before it opens

1. Each project confirms its addresses and audits the contracts; what they find is fixed.
2. **The 10k Squad has to list our NFT contract** in its transfer validator, and keep it listed: until then a
   stake is refused, and taking an NFT back asks the same check. `needsListing` in the config marks it.
3. The owner launches the contracts from their own wallet: one for NFTs, one each for CHOG, MONCOCK and MOLANDAK.
4. Set `NEXT_PUBLIC_STAKING_NFT_CONTRACT`, `NEXT_PUBLIC_STAKING_TOKEN_CONTRACT_CHOG`, `…_MONCOCK` and
   `…_MOLANDAK`, then `NEXT_PUBLIC_STAKING_ENABLED=1`. All must be set, and it needs season 2 (from 5 January 2027).

Known limits: a project that can pause, block or change its own token can still affect a staked one. An NFT
sent straight to the contract without `stake` is stuck.

## Spins for MON

99 MON goes to the Simp treasury and adds 40 slot spins at once. It's one payment, not a subscription.
They are used after the free ones, up to 40 a day, and have no end date. A payment counts once
(`SPINS` in `src/lib/shop/prices.ts`, `src/lib/server/spinbank.ts`).

## What changed on the site

| What | Now |
|---|---|
| Casino | in a tower, with the Monad and Category Labs offices outside the window; smaller NFT frames; a Simp Cult graffiti wall |
| Projects | two slides of 15, each project with its own logo |
| Founder | the head from the founder's profile picture, no mask; the office is closed behind glass |
| Monad Cards | a museum: cards can be opened, turned over and paged through |
| Tapping on a phone | a slightly wobbly tap still walks. That players don't walk at all could not be reproduced |
| Roulette | your bets in a panel on the right, the same bets grouped; on a phone, tap "Bet" |
| Leaderboard | others' results within about 25 seconds, your own when the board comes into view |
| Blackjack | no flicker, sway or grain, and a quieter dealer |
| Chog Fight, Moncock Fight, Derby | Simp Cult crash shirts in the crowd; blows that land and are seen to; lap 1, 2, 3 and winner graphics in place of the news board |
| Bug reports | 10,000 points for a real bug, on the Earn page, paid once after an admin approves it |

## Freezes fixed

- Blackjack: a lost answer left "No hand on the table" with a hand still open. It now clears and says what the hand paid.
- Blackjack: a fault in the 3D picture froze the table or broke the page. It now falls back to the flat table.
- Blackjack: going offline replaced the table. It now stays, and catches up.
- Roulette and slot: a sound fault left a spin stuck for good.

## Limits

| What | Value | Where |
|---|---|---|
| Roulette, one spin | 10,000 (was 5,000), new 5,000 chip | `src/games/roulette/config.ts` |
| Bug report reward | 10,000; 3 a day and 3 waiting per wallet, 100 waiting in all | `src/lib/points/bugRules.ts` |
| Leaderboard check | every 10 s while watched, every 60 s after 8,000 commands in a day | `src/app/api/points/leaderboard/live.ts` |
| Slot spins | 50 a day, 90 with a staked NFT or bought spins | `src/lib/server/playlimit.ts` |

**Good to know.** Approving bug reports needs an admin wallet (`POINTS_ADMINS`). A payment comes from the
pot of the reporter's group, and a report stays waiting if that pot is used up for the moment.
