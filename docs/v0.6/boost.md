# Fight power boost (v0.6)

A bettor who already backs a fighter in a live fight can spend extra points while the fight is on to
**power that fighter up on screen for everyone watching**. The fighter gets an aura, bigger hit
sparks and a "POWER BOOST" plate. The crowd surges, a banner reads "POWER BOOST · Spike · by
0x12ab…cdef", and the commentary can call it.

**A boost never changes the fight.** The commit–reveal seed fixes the winner and the whole script
before the bell (`fair.ts`), and nobody else's odds or payouts move. What a boost does for the wallet
that bought it changed in v0.7.6 (next section). The purchase step says it in these words:

> Your fighter wins: the boost comes back in full. Loses: a random second chance, up to 5%, to be paid as if they won. The fight itself never changes.

## Boosts pay back (v0.7.6)

Owner, 2026-12-23: *"if the user wins the bet, the boost points are fully refunded. The boost itself
only increases winning chance by 5% or less and remains random."* It applies to rounds of both fights
that lock at or after `LIVE.boostBackAt`. Earlier rounds keep the v0.6 rule, where a boost is spent.

| the boosted fighter | the wallet's bet on it | its boosts |
|---|---|---|
| wins | pays as always | **all paid back** |
| loses, the roll comes in | **paid as if the fighter had won** (record marked `saved`) | **all paid back** |
| loses, the roll misses | lost | spent |
| the round is refunded (seed re-check) | refunded | all paid back |

**The second chance** depends on how many boosts the wallet bought on that fighter: **3%** for one,
**4%** for two, **5%** for three (`BOOST_BACK.chance`, capped by `maxChance` 0.05). There is one roll
per wallet and round.

**Why it has its own seed.** The fight's seed, and so its winner, is public from the bell, while
boosts are still on sale. A roll made from that seed could be worked out before paying. So each round
has a second secret seed, from `LIVE.boostTag`. Its SHA-256 hash is public from the round's open
(`boostSeal.hash`), and the seed only once the show is over (`boostSeal.seed`, also on `previous`).

**Check a roll yourself:** `HMAC-SHA256(key = boost seed, msg = "live-<game>-<slot>:<address in lower
case>")`, take the first 8 hex digits as a number and divide by 2^32. Below 0.03 / 0.04 / 0.05, the
second chance came in. In code: `boostRoll()` and `boostChance()` in `live/boost.ts`.

**It can't be farmed.** A boost costs at least twice the wallet's stake S on that fighter, and the
best price on a fight is ×4.29. On a known loser, three boosts cost at least 6S and return on average
at most 5% × (4.29S + 6S) = 0.51S. On a known winner, a boost returns exactly what it cost. So a
boost never has a positive expected return for someone who already knows the result, and on a winner
it is a free light show. `boost-back.test.ts` checks this over a range of prices, stakes and pots.

**Settlement** (`live/core.ts settleSlot`), every step idempotent, so a retry ends the same:

1. Decide the boosts. A `pending` one is asked about again with its own ledger ref: taken in time, it
   counts; taken only now, it is handed back under `<ref>:void`; refused, it is dropped. If the ledger
   doesn't answer, nothing of that wallet settles until a retry can ask.
2. Settle the stakes, with a saved wallet's stakes on that fighter paid as wins under the same ref.
3. Pay the boosts back under `<ref>:back` with the boost's own reason (so the boards undo the spend),
   or mark them `spent`. The outcome goes on one of the wallet's stakes: `boost: { spent, back }`.

A debit counts only if the ledger took it within `BOOST_BACK.lateMs` (4 s) after boosts close. That
is before the show ends, so before any settlement and before the boost seed is shown.

Code: `src/games/arena/live/boost.ts` (rules, shared by server and client), `live/core.ts` `boost()`,
`src/app/api/games/arena/live/boost/route.ts`, `ui/useLiveArena.ts` (boost additions),
`ui/BoostPanel.tsx`, `ui/three/boost/*` (stage store, 3D effect, banner).

## The rules

| | |
|---|---|
| Games | `chog-fight`, `moncock-fight` only (never the Derby) |
| Who | a signed-in wallet (the bet route's session, same-origin and rate-limit guards) holding a **confirmed** (`placed`) stake on that fighter in that round. Guest-trial stakes live only in the browser, so they never count. A stake that is still `placing`, or was `cancelled` or `void`, doesn't count. Guests and demo users see why they can't boost. Demo mode (`?demo=1`) boosts with pretend points, on that screen only |
| When | from the bell (`lockAt`) until **5 s before the show ends** (`lockAt + showMs − 5000`) |
| Cost | `max(ceil(0.5 × pot), 2 × own)`, whole points, at least 1 |
| pot | every wallet's confirmed real stakes in the round (all fighters). The house crowd (bots) is never in it |
| own | the wallet's own confirmed stakes on the fighter it boosts |
| Limit | 3 boosts per wallet per round (any fighters) |
| Retries | idempotent on `requestId`: a retry answers with the same boost and never charges twice |
| Price | the client sends the `cost` it showed. If the server's price is higher (more bets landed), it refuses with `price` and the new `cost`. It never charges more than the price shown |

Examples: alone on the card with 100 on red costs `max(50, 200)` = **200**. With a 1,375 pot and 350
of your own on red, it costs `max(688, 700)` = **700**. With 25 on a fighter in that same pot, it
costs `max(688, 50)` = **688**.

Corners: entrant 0 is the **RED** corner, entrant 1 the **BLUE** corner.

### Configuration (`BOOST` in `live/boost.ts`)

| key | value | what it does |
|---|---|---|
| `games` | `["chog-fight", "moncock-fight"]` | games that have boosts |
| `potShare` | `0.5` | the pot term |
| `stakeMultiple` | `2` | the own-stake term |
| `maxPerRound` | `3` | boosts per wallet per round |
| `closeBeforeEndMs` | `5000` | how long before the show's end boosts close |
| `fxMs` | `6000` | how long one boost plays on stage |
| `syncMs` | `1500` | a boost seen this soon after purchase plays from its own moment (in sync for everyone) |
| `staleMs` | `15000` | a boost first seen later than this (a reload mid-fight) doesn't play |
| `pendingQuietMs` | `6000` | a boost still being paid for stays off the public list this long (= `LIVE_BETS.lockBudgetMs`) |
| `pollMs` | `6000` | how often a room re-reads the round during a fight with real bettors |
| `ttlSec` | `86400` | how long the boosts hash lives (rounds that pay back: `BOOST_BACK.ttlSec`, 7 days, like the stakes) |

## API

`POST /api/games/arena/live/boost` (signed in, JSON, same-origin, `maxDuration` 8 s, 20 a minute per
wallet per instance, refused on previews):

```json
{ "game": "chog-fight", "slot": 800, "pick": 0, "requestId": "6–64 chars [A-Za-z0-9_-]", "cost": 200 }
```

`cost` is optional (the price the user confirmed). On success:

```json
{ "boost": { "name": "0x12ab…cdef", "pick": 0, "at": 1766256015000, "cost": 200 },
  "balance": 9700,
  "boosts": [{ "name": "0x12ab…cdef", "pick": 0, "at": 1766256015000 }] }
```

`balance` is null when the ledger didn't say (a retry of a boost that went through). Refusals use
the live arena's error shape `{ code, error, cost? }`:

| status · code | when |
|---|---|
| 400 `bad-request` | not a fight game, a bad pick, request id or price |
| 401 `unauthorized` | signed out |
| 402 `insufficient` | the balance can't cover it (`cost` given). Nothing is written or charged |
| 403 `no-stake` | no confirmed stake on that fighter this round |
| 409 `closed` | before the bell, in the last 5 s, after the fight, or a stale `slot` |
| 409 `price` | the price went up since it was shown (`cost` is the new one). Nothing is charged |
| 409 `limit` | the wallet already has 3 this round |
| 409 `already` | that request id was used for the other fighter |
| 409 `busy` | the wallet's last boost on this round is still going through (retry) |
| 503 `pending` | the debit didn't answer. Retry the **same** request id: it finishes and is never charged twice |

`GET /api/games/arena/live` now carries `boosts?: { name, pick, at }[]`, oldest first. It is `[]`
outside a fight's show. The cost and request id stay private. Older clients ignore it, and the CDN
caching is unchanged.

## Storage

- `live:<game>:boosts:<slot>`: a hash, field `<address>#<k>` (k = 0, 1, 2) →
  `{ name, pick, at, cost, req, status: "pending" | "on" | "back" | "spent" | "void" }`. TTL 1 day (7 for
  rounds that pay back), set on the round's first boost. It is **not** the bets hash; settlement reads
  it only for rounds that pay back.
- `{live:<game>:boosts:<slot>}:boostlock:<address>`: the wallet's boost lock, the bet lock's pattern.
  It is SETNX with a token and a 10 s TTL, writes are fenced by it (`hwriteIf`, one single-slot Lua
  script), it stops after 6 s, and it is released with `delIf`. It is hash-tagged with the boosts
  hash, so the fenced writes work on any Redis topology. It uses no new KV method, so the KV contract
  (`kvContract.ts`) already covers it.

Each request runs these steps under the lock:

1. Read the round's boosts.
2. If this `requestId` already has a boost, answer with it or finish paying for it.
3. Check the window, the limit, the stake and the price.
4. Write the boost `pending` (HSETNX).
5. Debit, with one immediate retry.
6. Mark the boost `on`.

A refused debit deletes the boost. A debit that doesn't answer leaves it `pending` and answers
`pending`. A `pending` boost stays off the public list for its first `pendingQuietMs` (6 s, the bet
lock's budget), while its request can still decide it, so a refused one never plays. After that it
shows, because a boost that was probably paid for must never go unseen. A retry that only comes after the window keeps a debit taken in time (the ledger's duplicate
carries the original time). A debit taken only on that late retry is credited straight back
(`…:void`), and the boost is dropped.

While a round's stakes are frozen, from `lockAt + 10 s + 2 s` until 2 s before the show ends, one
read of the bets hash per instance serves every public poll and every boost check. In that stretch
no stake write can land: every bet request's lock was taken before the bell and lives 10 s, and
settlement only starts at the show's end.

## Ledger

- Reason: **`game:arena-live:<game>:boost`** (e.g. `game:arena-live:chog-fight:boost`).
- Ref: `live-<game>-<slot>:boost:<requestId>`. A late debit handed back is credited under
  `<ref>:void` with the same reason. A boost paid back is credited under `<ref>:back`, same reason.
- `{ countRound: false }`, and the reason never ends in `:bet`.
- The portal's activity list shows these as "Arena live · chog-fight" (`src/app/portal/lib.ts`
  `reasonLabel` splits on `:`). A one-line special case there would read better: "Chog Fight · boost".

## How a boost counts on the boards

A boost **is a game spend**. `src/lib/points/ledger.ts` `apply()` moves the game boards for every
non-emission reason that starts with `game:`. So a boost of cost C:

- lowers the wallet's **season game net** (`gnet:<season>`) by exactly C;
- lowers **this week's game board** (`gweek:<week>`, the weekly prize ranking) by exactly C;
- lowers the **"with games" total** (`lbt:<season>`) by exactly C;
- leaves **season points** (`lb:<season>`) alone, so *balance = season points + game result* stays true;
- **never counts a played round** (`gweekn:<week>`). The ledger counts a round only for a reason
  ending in `:bet`, and the live arena counts its rounds itself at settlement. So the weekly
  25-round minimum can't be farmed by boosting. The boost's ref doesn't match the live-stake pattern
  `scripts/points-backfill-game-boards.mjs` rebuilds rounds from (`src/lib/points/rounds.ts`), so a
  board rebuild counts boosts the same way (game net yes, rounds no).

The confirm step says it plainly: "Counts as points spent in games this week."
`live/__tests__/boost-ledger.test.ts` locks this in on the real ledger.

## Redis cost

Measured by `live/__tests__/boost.test.ts`, which counts every store call:

| what | commands |
|---|---|
| a round's first boost on a cold instance | 7 store (`setnx, hgetall boosts, hgetall bets, hwriteIf, expire, hwriteIf, delIf`) + 1 ledger EVAL = **8** |
| a later boost (stakes read shared) | 5 store + 1 ledger = **6** |
| a refused boost (window, stake, limit, price) | 0–3 (no write, no ledger call) |
| a public poll during a fight with real stakes | **1** (the boosts hash; the stakes come from the frozen read) |
| a public poll during a fight with no real stakes | **0** after the instance's first read (no boosts read at all) |
| a poll while betting | unchanged (1) |

Show-time polling only runs while a fight with real bettors (or boosts) is on. It stops once boosts
close, on a shared bucket key (`boost-<slot>-<floor(t / 6000)>`) that the CDN shares between
viewers. A 110 s fight is ≈ 18 polls, so about **≤ 19 commands per fight with real bettors, per
CDN region**. A quiet fight costs nothing extra. If 30% of the 576 fights a day had real bettors,
that would be ≈ 100k commands a month, the worst case to watch on the free tier. At 10% it is ≈ 33k.

## Client

- `useLiveArena(game)` adds `boosts` (this round's, oldest first), `boostView` (the panel's state,
  both corners' prices and why not), `boost(pick, cost) → Promise<boolean>`, `boosting` (the corner
  being boosted) and `boostMessage` (`{ ok, text } | null`). It also polls during the show as above.
  The poll takes only `boosts` from the response: it never replaces the round, the show or the
  clock estimate mid-fight. It writes `boostStage` (`ui/three/boost/store.ts`). When a new boost lands it plays the crowd's
  surge (`sfx.ohh(1)`) unless muted.
- `ui/BoostPanel.tsx` (props documented in the file) shows, during the fight, both corners' prices
  and the fairness line, then a confirm step, then the outcome. Viewers who can't boost see why.
- `ui/three/boost/BoostFx.tsx` (3D, in the fight scenes) and `ui/three/boost/world.ts` add an aura,
  embers, a floor ring and a "POWER BOOST · RED/BLUE CORNER" plate on the boosted fighter. The
  boosted fighter's landed blows (from the script's own contact moments: `hits.ts`) throw bigger
  spark bursts off the other fighter, and the crowd's phones flash. It adds about 4 draw calls per
  powered-up fighter, up to 4 bursts and 1 for the crowd, all GPU-animated. "mid" / constrained
  halve the points and drop the flashes. It is hidden, with no draw calls, while no boost plays, and
  it never changes the fight's timing.
- `ui/three/boost/BoostOverlay.tsx` is the banner over the stage (both views). On the flat view it
  adds a glow up the boosted fighter's side: red left, blue right.

## Tests

- `live/__tests__/boost-back.test.ts` covers the pay-back rule: win, loss, second chance, the 3/4/5%
  steps, the round before the switch, a credit that fails or whose answer is lost, undecided debits,
  the sealed seed, an even roll and the no-farming check.
- `live/__tests__/boost.test.ts` covers:
  - the formula, and the client quote matching the server's;
  - the window and the panel states;
  - the refusals: before the bell, the last 5 s, no stake, the other fighter, cancelled, the Derby, bad input;
  - a stale quote refused uncharged;
  - idempotency and the "already" case;
  - the limit under racing requests;
  - a short balance;
  - lost and timed-out debits, and a young `pending` boost hidden;
  - a stake confirmed in the bet lock's tail counting for a boost on a warm instance;
  - the late retry (kept and refunded);
  - the payload shape, and no reads on quiet rounds or the Derby;
  - Moncock;
  - settlement, payouts, results and the stakes byte-identical with and without boosts (rounds before the switch);
  - the command counts.
- `live/__tests__/boost-ledger.test.ts` runs on the real ledger. It checks that game net, this
  week's board and the total drop by exactly C, that season points and round counts are unchanged,
  that retries are no-ops, the reason and ref, and that the round settles and counts identically
  with and without a boost.
- `__tests__/boost-stage.test.ts` covers the stage store's timing (in sync, late, stale), the
  envelope, and that sparks fall only on the boosted fighter's own landed blows.

## Risks

- **The visuals have never run in a browser.** The shaders, the plate, the point sizes and the
  banner were type-checked and linted only (no dev server in this build). Check them on the low
  and high tiers before release.
- **A debit whose answer is lost, with a client that never retries.** The boost stays `pending`.
  It still shows (it was probably paid), but nothing confirms the charge. The client retries the
  same request id up to 4 times, and support can find the ledger entry by its reason.
- **A `pending` boost whose debit never landed** (its answer lost, then never retried) plays once,
  6 s late. That is a free visual, never a charge. A refused debit never plays (see `pendingQuietMs`).
- **Viewers see other people's boosts 0–11 s late** (poll every 6 s plus the CDN's 3 + 2 s). Late
  boosts play from when they arrive, and the booster sees their own at once.
- **The frozen-stakes read** assumes instance clocks within 2 s of each other (Vercel's are NTP).
- **The show-time polls cost Redis** in proportion to fights with real bettors. See the estimate
  above; `BOOST.pollMs` is the knob.
