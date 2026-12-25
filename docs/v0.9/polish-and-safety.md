# v0.9.14: polish and safety

What changed for the people who play, for the team, and what to know when running the site. The Christmas double is in [spoints.md](spoints.md), the NFT update in [treasury-value-and-nft-update.md](treasury-value-and-nft-update.md).

## For everybody

- One look for buttons, fields, focus rings, windows and messages on every page, on phones held either way.
- The front page looks as before. Only its small faults are gone.
- Slot, 21 and roulette: results and buttons keep their place, and the free tries say clearly what they are.
- Live arena: nothing that decides a round changed. The rows, the board and the free tries fit small phones.
- Tour: Back and a reload return to the same stop, and Escape no longer throws you out.
- ATM: an amount with a point is no longer read as a larger one. If the exchange pays clearly less MON than the market, the ATM says so, and at a very bad price it doesn't swap.
- Billboard: a half-written advert survives a reload.

## The weekly prizes

- A bet counts for the week it was placed in, whenever its round is paid.
- Last week's list is made from Monday 06:00 UTC, once its last rounds are paid. Until then the page says so.
- If a wallet on the list has lost its place, the next one moves up.
- The admin list shows for each winner what they bought, when they first played, what they bet that week, their biggest single win, and anything carried over from the week before. Look at it before approving.
- A season can only be closed while prizes are open if the admin ticks a box for it.

## For the team

- Paying prizes, granting Points and closing a season need a wallet from `POINTS_ADMINS` that has signed in within the last 12 hours, once that setting holds a wallet. The shared password alone opens the rest.
- The password door allows five tries per address in 15 minutes. A password of 16 characters or more keeps strangers from locking it for everybody.
- Signing out also ends the admin pass in that browser.
- Every admin action that pays, takes away or publishes says who did it.
- Preview copies of the site don't write to the points database. `PREVIEW_WRITES=1` allows it for a preview that has a database of its own.

## Settings

| Setting | What it needs |
| --- | --- |
| `POINTS_DB_URL`, `POINTS_DB_TOKEN` | Both, in production |
| `SESSION_SECRET`, `LIVE_ARENA_SECRET` | 32 characters or more. A shorter arena secret writes a warning in the log |
| `POINTS_SNAPSHOT_SECRET` | Set it to the value in use now before changing any other secret, or the season's surprise checks move |
| `POINTS_ADMINS` | Wallets somebody on the team can really sign with |

## Going back to an older version

v0.9.6 is the oldest one that works with today's data. When going back from this version:

- Do it while nobody has an open hand of 21. Hands dealt by this version are out of sight until it is live again, for up to 7 days.
- A purchase made during the Christmas double and collected on a version before 0.9.13 brings its Points once it is collected again here.
