# v0.6 UI: site chrome, the rules popup, the live arena's bet screen

What changed for players, where it lives, and the values to know.

## Home page

- **Play the machine** goes to `/games` (the game list on the machine screen), not straight into the slot. The footer's "The machine" link does the same (`src/components/Footer.tsx`).
- **Brand rail** at the top right of the hero, under the nav (`BrandRail` in `src/components/home/Hero.tsx`, styles `.brandRail` … `.openSeaWord` in `home.module.css`). It shows `MONAD × ♥ SIMP CULT | OpenSea`:
  - The Monad mark (`components/brand/MonadMark`, which is still a placeholder) links to `MONAD_X = "https://x.com/Monad"`. This is exported from Hero.tsx because `LINKS` has no entry for it yet.
  - The heart and "SIMP CULT" link to `LINKS.x` (https://x.com/monadsimpcult).
  - The OpenSea glyph (`Icon name="opensea"`) links to `LINKS.opensea` (https://opensea.io/collection/monad-simp-cult). Below 480 px only the glyph shows.
  - Every link opens in a new tab with `rel="noreferrer"` and has an aria-label ending "(opens in a new tab)". Each tap target is at least 44 px.
  - The nav's own logo still links home.

## The rules popup (every game)

`src/components/RulesGate.tsx` (+ `RulesGate.module.css`), with the text in `src/lib/rules/index.ts`.

- **Where it is mounted:**
  - `SlotGame.tsx`: first key in the HUD row.
  - `RouletteGame.tsx`: first key on the rail.
  - `BlackjackGame.tsx`: before the table card key.
  - `LiveArena.tsx`: room header, beside the balance. This covers Chog Fight, Moncock Fight and the Molandak Derby. The solo arena routes (`/games/chog-fight` etc.) redirect to the live room.
- **Behaviour:**
  - It opens on its own the first time a game is opened in a browser.
  - Closing it any way (Skip, ×, Esc, the scrim, or "Got it, let me play" on the last step) records it as seen.
  - The **Rules** key reopens it at any time.
- **Seen state:**
  - Stored per game in localStorage under `simp:rules:<game>`, for example `simp:rules:chog-fight`.
  - The value is `RULES_VERSION` (now `1`). Raise `RULES_VERSION` in `lib/rules/index.ts` when the rules change materially, and everyone sees the popup once more.
  - If storage is blocked, an in-memory fallback is used. Other tabs stay in sync through the `storage` event.
- **When it opens on its own in the live room (the autoRules policy):**
  - It opens only for the room the viewer came for: the first room the page shows, or one they picked.
  - When "follow the action" moves to the next show, it never pops up mid-bet.
  - It never opens on its own in full screen or theatre mode.
  - The Rules key works everywhere.
- **Accessibility:**
  - `role="dialog"`, `aria-modal`, labelled by the step title and described by the step body.
  - Focus moves into the popup and is trapped there, Esc closes it, and the rest of the page is inert. All of this comes from `useDialog` in `components/motion`.
  - Focus returns to where it was on close, and the step body is `aria-live`.
  - Controls: Back, Next and Skip. ←/→ step through. The step dots are buttons with `aria-current="step"`.
  - On phones (≤ 560 px) the popup becomes a bottom sheet with full-width keys.
- **Text:** body lines are 17 px bold on the dark panel.
  - The solo games have 4 steps: How it plays / Stakes and payouts / Fair play / Your points.
  - The live games have 5 steps: How it works / Betting / Odds and payouts / Fair play / Your points.

### Where every figure in the rules comes from

Every number is read from the config that enforces it. `src/lib/rules/__tests__/rules.test.ts` fails if the text and the code disagree.

| Game | Source |
|---|---|
| The machine | `games/slot/config.ts`: `LINES`, `BET_STEPS`, `LINE_RULES` (top two pays), `SCATTER_PAYS`, `TARGET_RTP` 96.1% / `HOUSE_EDGE`. No rounding is claimed. |
| Roulette | `games/roulette/config.ts`: `POCKETS` 37, `MIN_BET` 10 a spot, `MIN_TOTAL`–`MAX_TOTAL` 10–5,000, `CHIPS`, `TARGET_RTP` 36/37 (97.30%). Payouts come from `games/roulette/bets.ts` `PAYOUT`. |
| 21 | `games/blackjack/config.ts`: `DECKS` 6, `DEALER_HITS_SOFT_17` (stands on soft 17), `BLACKJACK_PAYS` 3:2, `MAX_HANDS` (split once), `DOUBLE_AFTER_SPLIT`, `BET_STEPS`, `MAX_BET`, `TARGET_RTP` ≈ 99.5%. |
| Live (all three) | `games/arena/live/schedule.ts` `LIVE` / `LIVE_BETS`: a round every 6 minutes (`cycleMsOf`; every 5 before `LIVE.rests.at`), betting closes `clientGraceMs` 3 s before the lock, up to `maxPicks` 3 picks, `maxPerPick` 5,000 each, `maxStakes` 20, and cancel within `cancelMs` 5 s but not in the last `cancelCutoffMs`. `arena/config.ts` supplies `BET_STEPS`, `TARGET_RTP` 96.5%, `MIN_MULTIPLIER` ×1.05, and whole points rounded down (the arena only). |
| Chog Fight | `engine.FIGHT_FORMAT.rounds`. The endings come from `CHOG_V3.ending`, with words in `CHOG_ENDINGS`, and there is never a draw. From Chog v6 (`LIVE.chogV6.at`) one more line names the specialties (`CHOG_SPECIALTY_KEYS`, `SPECIALTY_INFO`) and says they never move a chance or a price. That line appears only while a v6 round is on (`chogV6Live(now)`). |
| Moncock Fight | `FIGHT_FORMAT.rounds`, "settled by a knockout in the last one" (script v3). A tripwire test fails if the live script version changes. |
| Molandak Derby | `DERBY_V4.maxField` 10 and `RACE_FORMAT.laps` 3. |
| Fairness | Commit-reveal as the code does it: the hash is published at the open, the seed is revealed at the lock, client seed `live-<game>-<slot>`, nonce = slot. The solo games are decided and paid on the server. |
| Who earns real points | `eligibleShort()` (`lib/eligible`), plus `POINTS_CONFIG.tx.activeUser` (50)+ Monad transactions, plus a Monad Card when `MONAD_CARD_ENABLED`. |
| Guest trial | `games/shared/guest.ts` `GUEST_TRIAL`: one try across `GUEST_GAMES` with pretend points, and nothing is stored on the server. Cancelling every live stake gives the try back. The text appears only while `GUEST_TRIAL.enabled`. |

### Label renames, so that "Rules" means one thing

- Roulette: the old "Rules" drawer is now **Pay table** (sheet title "Pay table").
- 21: the old drawer key is now **Table card**. Its sheet title "House rules" is unchanged.
- The slot keeps **Pay card**.

## RED CORNER vs BLUE CORNER (every fight bet screen)

- `src/lib/rules/corners.ts` defines `FIGHT_CORNERS`:
  - Entrant 0 is **RED CORNER**: `#d3202f`, ink `#ff8a95`.
  - Entrant 1 is **BLUE CORNER**: `#1f5fe0`, ink `#8db4ff`.
  - The colours equal `ui/three/looks.ts` `CORNER`, and a test checks this.
  - `cornerName(i, name)` gives "RED · Spike".
- **Where the corner shows:**
  - The live cards: a corner banner on the top edge and a corner-tinted card.
  - The bet key: "Bet 50 on RED · Zen", in the corner's colour.
  - The room list: "250 on BLUE · Spike", coloured.
  - Your bets, the winner line, and the "last Chog Fight: RED · Spike won" line.
  - The stage tags, top left and top right. Phones show only RED and BLUE, so the tags stay clear of the stage's own scoreboard.
  - `ArenaGame.tsx` (the solo arena component, unmounted today) has the same labels.
- **3D check (screenshots):**
  - Chog: Zen in RED is on the left of the ring and Spike in BLUE is on the right.
  - Moncock: the left rooster stands on the red ring mark and the right one on the blue.
  - The engine agrees: `entrance.ts` puts side 0 on the left, and `broadcast.ts` writes RED CORNER for entrant 0.
  - The 3D corners and the cards match.

## The live room by phase (`LiveArena.tsx`)

- **While betting (the choice screen).** The heading is "back a corner" for fights and "pick your …" for the Derby. Each card shows:
  - the name, price and chance;
  - rating, condition, record and rest, and style;
  - for Chog, the profile line ("The Monk" · patient counter-puncher · southpaw) and **specialty**. From v6 the specialty comes from the form guide (`cardLine().spec`, for example "Wrestler · takedowns and pins", with the full line as a tooltip). Before v6 the card shows "best at:" the profile's first strength.
  - for the Derby, how the runner races (`runnerProfile().races`);
  - the last 5 results as chips (W/L for fights, finishing places for the Derby);
  - who is backing it: the count and the points.

  Moncock has no profiles, so no specialty is claimed for it.
- **Once live, and while the result is up.** The heading becomes "live now · the numbers". The cards fold to name, corner, price and chance only. **show fighter details / show runner details** opens them again. Your bets, the fairness fold and the room list stay where they are.
- The boost panel slot is marked `{/* v0.6 boost panel mounts here */}`, just above the bet messages and outside every branch.

## Full screen on the live stage

- The ⤢ key sits at the top right of the stage (`ScreenKey`, 44 px).
- The full-screen host is the arena wrapper (`.wrap`), not the room. "Follow the action" remounts the room each show, which would otherwise throw the viewer out of full screen.
- Full screen shows the clock bar, the stage and the commentary strip: everything inside `.screen`. The rest is hidden.
- **Fullscreen API:** the request is `requestFullscreen({ navigationUI: "hide" })` or `webkitRequestFullscreen`, made synchronously in the tap. Esc exits, as the browser does.
- **Theatre (the CSS stand-in):**
  - Used where element full screen is missing (Safari on iPhone), refused, or left unanswered for `FS_PATIENCE_MS = 1200` ms.
  - `.wrap[data-screen="theatre"]` becomes a fixed layer at z-index 80 at `100dvh`, with safe-area padding.
  - `html[data-theatre="on"]` hides the nav (`chrome.module.css`) and stops page scroll.
  - The page template's fade-in transform is parked while theatre is on, so the fixed layer really is fixed to the screen.
  - Esc or the key leaves theatre mode, and the scroll position is restored.
- `data-screen` on `.wrap` is `"full"` or `"theatre"`. The rules popup does not open on its own while either is set.

## Not done here (owned elsewhere)

- Full screen for the solo 3D stages (slot, roulette, 21): their stage CSS is the casino agent's.
- FlatShow, the 2D fight view: its corner labels are the engine agent's.
