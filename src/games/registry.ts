/**
 * Game registry: every game on /games is one entry here.
 *
 * Add a game:
 *   1. Put its logic in `src/games/<id>/` (config, engine, server code).
 *   2. Put its page in `src/app/games/<id>/page.tsx` and any API under
 *      `src/app/api/games/<id>/`.
 *   3. Add an entry below with `status: "live"` (plus `preview` art and a
 *      `playUnit`). The /games hub renders it; no hub edits needed.
 *   Games only touch points through the Points API (getBalance/credit/debit).
 */
import { MAX_BET, MIN_BET } from "./slot/config";
import { MAX_TOTAL as ROULETTE_MAX, MIN_TOTAL as ROULETTE_MIN } from "./roulette/config";
import { MAX_BET as BJ_MAX_BET, MIN_BET as BJ_MIN_BET } from "./blackjack/config";
import { MAX_BET as ARENA_MAX_BET, MIN_BET as ARENA_MIN_BET } from "./arena/config";

export type GameStatus = "live" | "soon";

export type GameEntry = {
  id: string;
  name: string;
  /** page route; ignored while status is "soon" */
  route: string;
  status: GameStatus;
  /** points per play */
  minBet: number;
  maxBet: number;
  /** one line for the hub card */
  tagline: string;
  /** what one play is called on the hub card, e.g. "spin" */
  playUnit?: string;
  /** up to 3 images (public paths) shown on the hub card */
  preview?: string[];
};

export const GAMES: readonly GameEntry[] = [
  {
    id: "slot",
    name: "Simp Machine",
    route: "/games/slot",
    status: "live",
    minBet: MIN_BET,
    maxBet: MAX_BET,
    tagline: "three reels of Monad mascots, simp faces (yours included) and SIMP wilds. line up three and your points multiply.",
    playUnit: "spin",
    preview: ["/games/slot/symbols/mascot-chog.webp", "/games/slot/symbols/wild.svg", "/games/slot/symbols/logo-monad-logomark.webp"],
  },
  {
    id: "roulette",
    name: "Roulette",
    route: "/games/roulette",
    status: "live",
    minBet: ROULETTE_MIN,
    maxBet: ROULETTE_MAX,
    tagline: "single-zero roulette in the back room. chips on the felt, one ivory ball, every number checkable.",
    playUnit: "spin",
    preview: ["/games/roulette/wheel.svg", "/games/roulette/chip.svg", "/games/roulette/zero.svg"],
  },
  {
    id: "blackjack",
    name: "21",
    route: "/games/blackjack",
    status: "live",
    minBet: BJ_MIN_BET,
    maxBet: BJ_MAX_BET,
    tagline: "blackjack in the back room. six decks, the dealer stands on 17, blackjack pays 3 to 2.",
    playUnit: "hand",
    preview: ["/games/blackjack/card-ace.svg", "/games/blackjack/neon-21.svg", "/games/blackjack/chip.svg"],
  },
  {
    id: "chog-fight",
    name: "Chog Fight",
    route: "/games/live?game=chog-fight",
    status: "live",
    minBet: ARENA_MIN_BET,
    maxBet: ARENA_MAX_BET,
    tagline: "two chogs, up to three rounds: a knockout, a pin or the judges. back the one you believe in; the odds are fixed before you bet.",
    playUnit: "live fight",
    preview: ["/games/chog-fight/preview-1.webp", "/games/chog-fight/preview-2.webp", "/games/chog-fight/preview-3.webp"],
  },
  {
    id: "moncock-fight",
    name: "Moncock Fight",
    route: "/games/live?game=moncock-fight",
    status: "live",
    minBet: ARENA_MIN_BET,
    maxBet: ARENA_MAX_BET,
    tagline: "gloves on in the velvet pit. three rounds, one rooster left standing. pick yours and set your stake.",
    playUnit: "live fight",
    preview: ["/games/moncock-fight/preview-1.webp", "/games/moncock-fight/preview-2.webp", "/games/moncock-fight/preview-3.webp"],
  },
  {
    id: "molandak-race",
    name: "Molandak Derby",
    route: "/games/live?game=molandak-race",
    status: "live",
    minBet: ARENA_MIN_BET,
    maxBet: ARENA_MAX_BET,
    tagline: "five to ten molandaks, three laps of a floodlit oval. pick a runner; long shots pay long.",
    playUnit: "live race",
    preview: ["/games/molandak-race/preview-1.webp", "/games/molandak-race/preview-2.webp", "/games/molandak-race/preview-3.webp"],
  },
];

export const liveGames = () => GAMES.filter((g) => g.status === "live");
export const getGame = (id: string) => GAMES.find((g) => g.id === id);
