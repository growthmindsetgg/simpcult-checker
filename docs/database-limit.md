# The database limit: cause, fix, reserve and backup

**The free way out is our own database on Cloudflare** (`cloudflare/points-db`, below). Until it is
switched on, the site keeps points, sign-ins and game rounds in one Upstash Redis database. Its free plan answers
**500,000 commands a calendar month**, then refuses every request, reads included, until the month
resets ([limit](https://upstash.com/docs/redis/troubleshooting/max_requests_limit),
[pricing](https://upstash.com/pricing/redis)).

## What happened

- The first database ran out by 17 December 2026. The site moved to a second one that night.
- The second ran out about 00:12 UTC on 22 December, after some 4.3 days: roughly 117,000 commands a
  day, against the 16,129 a day that fit the free plan.

Few visitors, many commands. The limit counts database commands, not people. The live logs of
21 December show about 10,000 requests from a handful of visitors (sampled, 24 points over the day),
mostly open Live Arena tabs asking again and people playing, and each request made ten or more commands:

1. **Every step of a game round is a command.** A Lua script is billed for itself plus every call
   inside it ([billing](https://upstash.com/docs/redis/overall/billing)). The script that moves points
   makes about ten. A slot spin cost 32 to 44 commands, a live arena bet about 28 plus settlement.
2. **Games were most of the traffic.** On the evening of 21 December they were about 85% of commands.
3. **Open tabs.** Each open Points page rebuilt the season meters every minute, and a signed-in visit
   cost about 90 commands.
4. **Nothing was counting**, so nothing could slow down before the wall.

## What changed

| Change | Where |
| --- | --- |
| Every command goes through one metered client, counted the way it is billed | `src/lib/server/redis.ts`, `usage.ts` |
| A daily share: when it is used, new game rounds rest until 00:00 UTC. Open rounds always finish | `src/lib/server/budget.ts`, `src/proxy.ts` |
| A reserve games can't touch: 25,000 commands, or 5% of a larger plan | `budget.ts` |
| The points script does the same work in fewer billed calls; slot pacing marks stay in memory | `src/lib/points/store.ts`, `src/lib/server/store.ts` |
| Reads asked for at the same moment travel as one command | `src/lib/points/store.ts` |
| Season meters and boards: one shared answer for five minutes, not one build per tab per minute | `http.ts`, `shared.ts` |

Why it holds: the share is worked out from what is really left, every day, so more players means games
rest earlier in the day, not that the site stops. Sign-in, check-ins, posts, reviews and payouts are
never paused. If those alone ever outgrow the plan (over about 16,000 commands a day), the plan has to
grow; the Usage tab shows that coming.

What it does not do: make unlimited play fit the free plan. That takes a paid plan.

## Measured

The built site against a stand-in database that bills the way Upstash documents (not the live one):

| Action | Commands before | Commands now |
| --- | --- | --- |
| Slot spin | 32 to 44 | 24 to 33 |
| Signed-in Points page | about 90 | 43 to 51 on the first visit, then about 30 |
| Season meters and boards, repeat | up to 24 | 0 |
| Daily check-in | not measured | 28 to 32 |

One member's day (open the page, check in, see the result) is about 110 commands. That is roughly 140
members a day on the free plan if nobody plays; every game round takes the place of about a quarter of
one member's visit, and the daily share decides how many rounds fit. 40 wallets spinning without pause used the
day's share of 7,500 in 14 seconds: games rested, and check-ins, the Points page and the boards kept
working. The meter read 2% under the billed number.

## Free: our own database on Cloudflare

| | Upstash free | Cloudflare free |
| --- | --- | --- |
| Limit | 500,000 commands a month (16,129 a day) | 100,000 requests and 100,000 rows written **a day** |
| When it is used up | Down until the 1st | Back at 00:00 UTC the same night |

Source: [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/).
It answers the same calls as Upstash, so the site's own code is the same on either. The site uses it
when `POINTS_DB_URL` and `POINTS_DB_TOKEN` are set; the Upstash database then becomes the daily copy.
Games rest at 75,000 a day, which leaves 25,000 for sign-in, check-ins and reviews. In a
rehearsal on Cloudflare's own local runtime our meter counted more than Cloudflare would for both
requests and rows written (13,813 against 6,685 and 9,438 for 485 spins). Rows read have their own
limit, 5 million a day; the boards are kept in the database's memory so that they stay far below it.

Switching (once):

1. Upstash, the points database, Backups, **Export**, and download the `.rdb` file. It holds players'
   data: keep it out of this repo.
2. `npx wrangler login`, then `node scripts/points-db-setup.mjs --rdb <file>`. It deploys, copies, reads
   everything back, compares, and only then gives the site the address. If the export isn't possible,
   `--live` copies straight from Upstash as soon as it answers again. By then people can play, so pause
   the site first: set `POINTS_PAUSED=1` on Vercel, deploy, copy, delete it. The tool refuses otherwise.
3. Deploy the site. To go back, delete the two `POINTS_DB_` settings and deploy again (points moved
   since the switch stay on Cloudflare).

## Sign-in while the database refuses

Sign-in needs a one-time code. When the database refuses requests, that code travels sealed in the
browser's own secure cookie instead (`src/lib/server/nonce.ts`), so signing in keeps working.

## Plans

| Plan | Cost | Fits |
| --- | --- | --- |
| Upstash free | $0 | Everything except all-day games |
| Cloudflare free (above) | $0 | Six times the room, every day. Recommended |
| Pay as you go, with a budget cap | $0.20 per 100,000 commands | $1 is 500,000 commands |
| Fixed 250 MB | $10 a month, no command limit | Steady heavy play |

To upgrade Upstash (no code changes, no data to move):

1. Vercel, the project, Storage, the points database, change plan. Pay as you go: set a budget cap.
2. Admin, Usage, **Monthly limit**: enter what the plan allows.
3. Admin, Usage, **Match the meter**: enter the month's count from the Upstash page. Do this after step 2,
   and again a day later: the two numbers should stay within a few percent.

## One-day buffer and backup

1. **Reserve.** 25,000 commands is more than one average day of the whole free plan.
2. **Daily copy.** The daily job (00:05 UTC) writes a copy to the older database: the public boards, and
   every wallet's balance, streak and season points (one per weekday, a week kept). It needs the
   `UPSTASH_*` variables to point at a database that still answers. On 22 December that one was at its
   own limit too, so there is no copy to fall back on until it resets or is replaced. The Usage tab
   shows the date of the last copy, or why it failed.
3. **Automatic fallback.** If the live database refuses, games pause with a message, and the boards and season meters are served from
   that copy with its time, and a player sees their last known balance and streak.
4. **Download.** Admin, Usage, Download backup.

The copy is never paid, bet or checked in from: two databases that both take writes could disagree
about who has what.

If the site is ever down for a whole day, add the date to `rewards.checkin.closedDays` in
`src/lib/points/config.ts`: streaks pass over it.

## Admin

- **Usage:** month against the limit, day by day, by area, reserve, how long it lasts, alerts. Games
  switch (automatic, keep open, pause), monthly limit, match the meter to Upstash's own number, backup.
- **Reviews:** approve or decline, with "Count 2×".
- **Wallets and bonuses:** "Give 2× today" (for example for an X post the checker couldn't read), and
  grants with "Count 2×".

## 2× for holders

A Simp Cult holder's daily check-in counts 2×, added on the check-in itself. A simp day and an admin's
2× are the same bonus: the largest applies, never two. Streak and Telegram bonuses multiply with it.
It stays inside the daily pot and the per-wallet cap.
