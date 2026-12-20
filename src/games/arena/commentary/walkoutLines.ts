/*
 * Chog Fight's ring-walk lines (walkout.ts calls them), by pool.
 *
 * The lines come from the commentary research's phrase bank
 * (.claude/skills/live-commentary/references/phrasebank.json, the source of truth: a line added
 * here goes there too). Each pool lists its lines by the tier they were written for: 0 steady,
 * 1 lifted, 2 surge, 3 peak. The dealer (core.ts) deals a moment from the lines of its own tier
 * first, and widens to the nearest tier when that tier has fewer than
 * COMMENTARY.intensity.minTierLines lines left that fit (config.ts).
 *
 * Placeholders: {red}/{blue} the corners, {a} the fighter walking and {b} the other, {fav}/{dog}
 * the favourite and the underdog. Only facts that are public while betting is open, never the
 * outcome. (The bank's `form` pool waits for a win streak in the lineup.)
 */
import { tiered, type Bank } from "./core";

export const WALKOUT_BANK: Bank = {
  open: {
    1: [
      "House lights down. Here we go!",
      "Lights out. The arena holds its breath.",
    ],
    2: [
      "Ladies and gentlemen, it's fight night!",
      "The lights go down… it's fight night!",
      "Fight night! Listen to this crowd!",
      "The arena goes dark… here we go!",
      "Fight night is here!",
      "Darkness, and a roar! Fight night!",
      "Here we go! Main event next!",
      "Listen to that! Fight night!",
    ],
  },
  red: {
    2: [
      "In the red corner, {red}!",
      "Out of the tunnel, {red}!",
      "Here comes {red}, red corner!",
      "First to the ring, {red}!",
      "Making the walk first, {red}!",
      "From the red corner, {red}!",
      "What a noise for {red}!",
      "Red corner: {red}!",
    ],
  },
  blue: {
    2: [
      "And in the blue corner, {blue}!",
      "Now the blue corner. Here's {blue}!",
      "Here comes {blue}, blue corner!",
      "Walking out second, {blue}!",
      "And now, {blue}!",
      "The roof lifts for {blue}!",
      "The blue corner, and here's {blue}!",
      "Through the tunnel, {blue}!",
    ],
  },
  fav: {
    1: [
      "{A} comes in as the favourite.",
      "All eyes on {a}, the favourite.",
      "{A}, the favourite, looks loose.",
      "The favourite, {a}, means business.",
      "{A} carries the favourite's tag.",
      "Big favourite, big pressure: {a}.",
      "The money is on {a}.",
    ],
  },
  dog: {
    1: [
      "{A}, the underdog, fears nothing.",
      "The underdog, {a}, looks relaxed.",
      "{A}, the outsider, loves it.",
      "{A}, the outsider, looks dangerous.",
      "The crowd loves an underdog like {a}!",
      "{A} came to spoil the party.",
    ],
  },
  even: {
    0: ["A coin toss, on paper."],
    1: [
      "{A} and {b}, dead level.",
      "Nothing between these two on paper.",
      "This one could go either way.",
      "Can't split {a} and {b}.",
      "Too close to call, this one.",
    ],
  },
  tape: {
    1: ["{Fav} has the odds, {dog} has the nerve."],
    2: [
      "On the tape, {fav} is favoured, {dog} the underdog!",
      "{Fav} on paper, {dog} with a puncher's chance!",
      "{Fav} is favoured, but {dog} came to fight!",
      "The money's on {fav}. Can {dog} upset it?",
      "Everyone expects {fav}. {Dog} expects a fight!",
      "{Fav} the favourite, {dog} the danger. Lights up!",
      "{Fav} the favourite, {dog} the dark horse!",
    ],
  },
  tapeEven: {
    1: [
      "Look at the numbers. Nothing splits them!",
      "Level in the betting. This one's a coin toss.",
    ],
    2: [
      "The tale of the tape says this is dead even!",
      "Evenly matched, and the lights are coming up!",
      "Fifty-fifty on paper. Somebody has to blink.",
      "Nothing between them. This could be a classic!",
    ],
  },
  pick: {
    1: [
      "There's your pick, {a}, into the ring!",
      "Your pick {a} is through the ropes!",
      "Your pick {a} climbs in!",
      "Your pick {a} soaks up the cheers!",
      "Your pick {a} is in the house!",
      "Up the steps goes your pick, {a}!",
    ],
  },
};

export const { lines: WALKOUT_LINES, tiers: WALKOUT_TIERS } = tiered(WALKOUT_BANK);
