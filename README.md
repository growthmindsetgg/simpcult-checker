# simp cult — simpcult.com

Next.js 16 site for the Monad Simp Cult NFT: lore, fully on-chain DAO, and a
single gateway (`/join`) that proves wallet ownership and binds a telegram
account to the holders-only group.

```
src/app/            pages + API routes (app router)
  /                 home (hero · story · two doors)
  /join             4-step gateway (connect · prove · bind telegram · done)
  /dao              proposals + voting
  /api/join/*       self-tx challenge + confirm
  /api/auth/*       SIWE + nonce + session
  /api/telegram/*   bot webhook + /link
  /api/cron/recheck daily holder re-check
src/components/     nav, footer, wallet modal, dao cards, Toast, GlobalRipple
src/lib/            config, wagmi, dao hooks, session hooks
src/lib/server/     chain client, kv store, sessions, telegram bot (server only)
contracts/          Foundry project: SimpDAO, the treasury's agent and launcher, staking + tests
```

## the gateway (`/join`)

`/verify` and `/security` 301-redirect to `/join`; `/checker` 301-redirects to
`/`. Four accordion cards — only the active one is expanded:

1. **connect wallet** — any EIP-6963 injected wallet or WalletConnect.
2. **prove it's yours** — default is a **self-transaction**: the server issues
   a unique random amount between `0.001` and `0.003` MON (6 random decimal
   digits, e.g. `0.001734 MON`), stored in Upstash under the lowercase address
   for 15 minutes. The user sends that exact amount from their wallet to
   itself; the server verifies `from == to == address`, `value == amountWei`,
   `status == success`, and the block timestamp is within the 15-min window.
   A small "sign a message instead (free)" link exposes the existing SIWE
   flow for wallets that don't want to pay gas. The server always re-reads
   the NFT balance from chain; `<1` returns a clear message with an OpenSea
   link.
3. **bind telegram** — holder types their `@username` (5–32 chars, letters/
   digits/underscore). The one-time code is stored with that handle; the bot
   only accepts the handshake from the matching `ctx.from.username`
   (case-insensitive). Mismatch → `"this code was bound to @X — verify again
   from the site with your current username"` and no invite.
4. **done** — "check telegram for your invite" + one-liner about `/status`
   and `/unlink`.

Existing re-check / kick / one-wallet-one-account logic is preserved
(`src/lib/server/telegram.ts`).

## 1. run locally

```bash
npm install
npm run dev                    # http://localhost:3000
```

Settings go into a file `.env.local` you create yourself (git ignores it), at least
`SESSION_SECRET`. Section 2 lists them.

Without Upstash env vars the app falls back to an in-memory store — fine for
local dev, NOT for Vercel: challenge amounts and telegram codes would not
persist between requests.

## 2. environment variables

Public (safe, build-time baked):

- `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SITE_DOMAIN`
- `NEXT_PUBLIC_MONAD_RPC` (optional: asked first by the browser; Monad's public servers are asked one after the other when it is busy)
- `NEXT_PUBLIC_NFT_ADDRESS` (ERC-721, Monad Simp Cult)
- `NEXT_PUBLIC_DAO_ADDRESS` (optional: the site finds the DAO through the NFT contract's owner; this overrides it)
- `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` (optional — enables QR / mobile)
- `NEXT_PUBLIC_TELEGRAM_BOT` (bot username without `@`)

Server-only (secrets):

- `SESSION_SECRET` — `openssl rand -hex 32` (≥32 chars; required in prod)
- `MONAD_RPC` — private RPC for server reads (optional: asked first; Monad's public servers are asked one after the other when it is busy)
- `POINTS_DB_URL` + `POINTS_DB_TOKEN`: our own database on Cloudflare (`cloudflare/points-db`), used first when set;
- `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` — **required in prod** without it;
  storage for the self-tx challenges and telegram link codes
- each database is an address and a token. With only one of the two set, the site has no database and says so
  in the log; no older one quietly takes its place. To go back to the older one, remove both
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_GROUP_ID`, `TELEGRAM_WEBHOOK_SECRET`
- `CRON_SECRET` — matches `vercel.json`'s daily cron auth
- `LIVE_ARENA_SECRET` — `openssl rand -hex 32` (≥32 chars; without it `SESSION_SECRET` is used): draws the
  live rounds. Replacing the one in use refunds open bets, draws the rounds not shown yet anew, and rounds
  already played no longer check out. Do it at a quiet time, and only when no older deployment can be opened
- `POINTS_SNAPSHOT_SECRET` (without it `CRON_SECRET`, then `SESSION_SECRET` is used): before replacing one
  of those, set it to the value in use now
- `TEAM_WALLETS`: more wallets of the team, with commas between them. What they pay in the shop doesn't count as income in the value of an NFT
- `POINTS_PAUSED`, `SHOP_PAUSED`, `SWAP_PAUSED`: `1` (or `true`, `yes`, `on`) pauses that part of the site
- `POINTS_ADMINS`: admin wallets, comma separated. `ADMIN_PASSWORD` (optional): opens `/portal/admin` without a
  wallet for 12 hours; use a long one. Changing it signs everyone out, deleting it turns it off

## 2b. run on Monad testnet (chain 10143)

Set `NEXT_PUBLIC_CHAIN=testnet` at build time. The site, wallet modal,
sign-in and server reads then use Monad testnet (`testnet-rpc.monad.xyz`,
explorer `testnet.monadexplorer.com`). Unset, it stays on mainnet (143).

A testnet deploy needs:

- its own points database (`POINTS_DB_URL` or Upstash): never point it at
  production's, or testnet rounds would move real points
- `NEXT_PUBLIC_NFT_ADDRESS` set to a testnet copy of the collection (there
  is no default on testnet)
- `MONAD_RPC` either unset or set to a testnet RPC

Vercel previews only show things: they answer everything that would change something (sign-in, game
rounds, check-ins, orders) with "this is a preview", because they may share production's points database.
Give a preview a database of its own and set `PREVIEW_WRITES=1` for it to try those too. Game rounds
never run there, live ones only as a demo.

Still mainnet-only for now: staking addresses (`src/lib/staking/config.ts`),
the Monad card and "50+ Monad txs" eligibility checks (`src/lib/points/`),
`contracts/foundry.toml`, and the treasury's token list. The treasury setup and
the DAO have not been tried on testnet.

## 3. create the treasury and the DAO (Monad mainnet, chain 143)

Nothing is deployed from the command line. The owner of the NFT contract opens
`/treasury/setup`, connects that wallet and follows the steps. One transaction
creates the treasury (an official Safe), the agent that makes the main wallet's
signature necessary, the DAO and the NFT mover. No private key is ever pasted
anywhere. How it works, who can do what, and what was tested:
[`docs/v0.8/treasury-and-dao.md`](docs/v0.8/treasury-and-dao.md) and
[`docs/v0.8/audit.md`](docs/v0.8/audit.md).

After changing a contract, test it and write the new code into the site:

```bash
cd contracts
forge install foundry-rs/forge-std OpenZeppelin/openzeppelin-contracts --no-git
forge test --no-match-path "test/fork/*"
cd .. && node contracts/export-site.mjs    # after `forge build --root contracts`
```

Never change the exported launcher (`src/lib/treasury/launcher-code.ts`) once a
treasury is live: the site recognises the treasury by that exact code.

## 4. deploy the site on Vercel

1. Push to GitHub, import in Vercel (framework: Next.js).
2. Vercel → Storage / Marketplace → **Upstash Redis** → connect. If the CLI
   `vercel integration add upstash` won't open the browser, do it in the
   dashboard: *Project → Storage → Create → Upstash Redis → Connect*. Vercel
   injects `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`
   automatically.
3. Add the other settings of section 2 as environment variables. `NEXT_PUBLIC_*`
   are baked at **build** time — redeploy after changes.
4. Domain: add `simpcult.com` and point DNS.
5. `vercel.json` schedules `/api/cron/recheck` daily on the Hobby plan.

## 5. telegram holder gate

1. @BotFather → `/newbot` → token → `TELEGRAM_BOT_TOKEN`; username →
   `NEXT_PUBLIC_TELEGRAM_BOT` (without `@`).
2. Make the group private, add the bot as **admin** with *invite users via
   link* and *ban users* rights. Get the chat id → `TELEGRAM_GROUP_ID`
   (`-100…`).
3. `TELEGRAM_WEBHOOK_SECRET`: random string. Register the webhook once. The command reads the token and
   the secret from `.env.local`, so neither ends up in a browser's or a terminal's history:
   ```
   node --env-file=.env.local -e 'fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/setWebhook`, { method: `POST`, headers: { [`content-type`]: `application/json` }, body: JSON.stringify({ url: `https://simpcult.com/api/telegram/webhook`, secret_token: process.env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: [`message`, `chat_member`] }) }).then((r) => r.json()).then((r) => console.log(r.ok, r.description))'
   ```
4. Flow: holder completes steps 1–2 on `/join`, types their `@username` in
   step 3, bot checks `ctx.from.username` matches the stored handle, re-reads
   NFT balance on-chain, hands out a single-use invite (10 min). Bot
   commands: `/status`, `/unlink`. Cron kicks non-holders. Anyone sneaking in
   via another link is removed on the `chat_member` update unless linked +
   holding.

## 6. wallet security model (summary — full version is in `/join` → "how this stays safe")

- One chain (Monad 143). Connectors: EIP-6963 injected + WalletConnect
  (gated by `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID`).
- Verification = SIWE (EIP-4361) **or** a self-transaction with a server-
  issued random MON amount. Signing in never requests an approval; the only
  one visitors can meet is for a swap at the ATM, for exactly the amount typed.
- Sessions are HMAC-signed httpOnly cookies; holder status is re-read from
  chain for every gated action.
- Strict CSP + security headers in `next.config.ts`.

## 7. content you maintain

- `data/archive-proposals.json`: the 12 Telegram votes from before the DAO, newest first, shown under DAO → Voting history.
- `src/lib/config.ts` — links, team credits, addresses (env overrides).
- `public/media/` — `Homepage.mp4` (home background), `story-image.jpg`.

## scripts

```
npm run dev / build / start / lint
node scripts/screenshots.mjs       # desktop + mobile smoke shots
cd contracts && forge test
```
