# v0.6.0: index

What v0.6 changed, where it is documented, and every config value it added. Each topic has its own
page in this folder; this page is the map.

| Topic | Page |
|---|---|
| Fight power boost (API, ledger, panel, 3D aura) | [boost.md](boost.md) |
| Chog Fight v6: specialties, top-rope moves, the cutover | [chog-v6.md](chog-v6.md) |
| Chog Fight 3D: rope hop, top-rope dives, branded kit, venue | [chog-3d.md](chog-3d.md) |
| Moncock pit, Molandak Derby, crowds: headbands, tees, rail sleeves | [ring-3d.md](ring-3d.md) |
| The two-person commentary booth | [commentary.md](commentary.md) |
| Casino: roulette croupier, blackjack dealer, character customiser | [casino.md](casino.md) |
| Site chrome, the rules popup, corner labels, choice/live views, full screen | [ui.md](ui.md) |

## Config values added in v0.6

| Value | Where | Setting | What it does |
|---|---|---|---|
| `LIVE.chogV6.at` | `src/games/arena/live/schedule.ts` | 21:30 UTC 2026-12-20, slot 834 (pinned in `live/__tests__/derby-field5.test.ts`) | first Chog round on script version 6 (specialties, top-rope moves). Never move it once live |
| `NEXT_PUBLIC_CHOG_V6_AT` | env, development only | ms or ISO date | moves the v6 cutover on a dev server; ignored in production, tests and scripts |
| `CHOG_SPECIALTY`, `SPECIALTY_INFO`, `CHOG_V6` | `src/games/arena/config.ts` | Striker: Brick, Sugar Rush · Brawler: Blush, Midnight · Wrestler: Velvet · High-flyer: Spike · Technician: Iron Paw, Zen | shape how a fighter fights and tends to win; never its chance or price |
| `BOOST` | `src/games/arena/live/boost.ts` | see below | the power boost |
| `COMMENTARY.booth` | `src/games/arena/commentary/config.ts` | crews, pool owners, `maxRun`, `clearMs`, takeover pools | who says each line |
| `DELIVERY.wrongGender` / `sameAsPartner` / `sharedPitch` / `seats` / `energies` | `src/games/arena/ui/delivery.ts` | 12 / 8 / male 0.86, female 1.2 / analyst pitch 0.97, volume 0.94 / peak pitch 1.05 | picks a device voice per commentator and how each seat sounds |
| `RULES_VERSION` | `src/lib/rules/index.ts` | 1 | bump to show the rules popup again to everyone who dismissed it |
| `FIGHT_CORNERS` | `src/lib/rules/corners.ts` | RED CORNER (left) / BLUE CORNER (right) | corner names and colours on cards, bets, the HUD and the 2D show |
| `LINKS.monadX` | `src/lib/config.ts` | https://x.com/Monad | Monad mark link (the Simp mark links to https://x.com/monadsimpcult, OpenSea to https://opensea.io/collection/monad-simp-cult) |
| `FS_PATIENCE_MS` | `src/games/arena/ui/LiveArena.tsx` | 1200 | how long to wait for real full screen before using the in-page theatre view |
| `HEAD_TOP` and the nav check | `src/games/blackjack/ui/three/Rig.tsx` | wide 0.02, phone 0.06 | how far the dealer's head may rise behind the header (kept below it when the nav links sit over her) |

## The power boost

- **Cost:** max(1, ceil(0.5 × the round's real stakes), 2 × your own stake on that fighter). Bots' house
  points are not counted in the pot.
- **Limits:** fights only (Chog and Moncock), only on a fighter you have bet on, 3 per wallet per round.
  Open from the bell until 5 s before the show ends.
- **Effect:** visual and social only. The boosted fighter glows, the crowd lifts, a banner names the
  booster and the analyst calls it. Nobody's winner, settlement or payout changes; the result was fixed
  by the fairness seed before the bell.
- **Ledger:** reason `game:arena-live:<game>:boost`, `{countRound: false}`. It lowers the wallet's game net,
  week and "with games" totals by the cost and never counts as a round.

## Commentary voices

- **Booths:**
  - Chog Fight: Dutch Malone (play-by-play) and Kat Reyes (analyst).
  - Moncock Fight: Graham Ashby and Leon Okafor.
  - Molandak Derby: Rory Quinlan and Fiona Hart.
- **Device voices:** each commentator gets a voice from the viewer's own device (Web Speech), chosen by
  gender from the voice's name; the analyst gets a different voice from their partner's where the device
  has a good one.
  - Samples: on Edge (natural voices) Dutch is Guy and Kat is Aria; Moncock is William and Ryan.
  - With only one usable voice, the analyst shares it at a pitch offset.
- **Voice lab:** open voices were tested in a separate lab (results kept outside the repo).
  - Licences: only Apache-2.0 and MIT voices were kept; non-commercial models were dropped.
  - Scores: none reached the 9/10 humanness bar on the automated measures (best about 7.1 on the proxy).
  - Status: a pre-rendered clip library is planned, waiting for a human listening pass. It is not shipped in v0.6.

## Branding assets

- **Monad mark:** a placeholder, not the official logo; swap it in one place. It is a purple
  (`#836EF9`) badge drawn in `src/lib/brand/marks.ts` and `src/components/brand/MonadMark.tsx`.
- **On the characters and sets:** all canvas-drawn text, no downloaded logos.
  - SIMPCULT headbands on every fighter and racer.
  - "MONAD x SIMPCULT" rope and rail sleeves.
  - Crowd tees: Monad, Chog, Simp Cult, Crashmarket and Nad.fun, about 20% each.
  - Croupier tee: MONAD + SIMP CULT.
  - Dealer tattoos: heart, wordmark and MONAD.
  - Chog kit: Simp Cult + Monad.
- **Customiser:** tees R3tard, Skrumpeys…; masks Keone James, Bill Monday Intern, Tunez, John Wrichkid.
  The look is saved per device and shown on the slot's seated Keone.

## Research

The Part B research (NFT staking, partner players, Nad.fun, a monthly tournament, $SIMP, OpenSea
metadata, "simp" on Crypto Twitter, a DAO) is held outside this public repo, with the owner's decisions.
