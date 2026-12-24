# The points database on Cloudflare

A small database for the points, streaks, sign-ins and game rounds, on Cloudflare's free plan
([Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/)): 100,000
requests and 100,000 rows written a day, starting again at 00:00 UTC, and 5 GB of room.

- `engine.mjs`: the commands the site uses, answered as Redis answers them, over SQLite. The site's four
  scripts are recognised by the name on their first line (`-- simp:apply`), so **a change to a script in
  `src/lib/points/store.ts` or `src/lib/server/store.ts` must be made in `engine.mjs` too**, and this
  worker deployed before the site.
- `worker.mjs`: Upstash's REST calls in front of it, behind a key (`DB_TOKEN`).
- Tests: `src/lib/server/__tests__/points-db.test.ts`.

Set up, copy and switch: `scripts/points-db-setup.mjs`. After a change here:

    npx wrangler@4 deploy --config cloudflare/points-db/wrangler.jsonc --name <its name on Cloudflare>
