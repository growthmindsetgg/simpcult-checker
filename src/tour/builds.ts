/**
 * What the projector says about this site: the builds that are out, newest first, and the one thing
 * being built next. Kept by hand. With every release:
 *
 *   1. add the build at the top of SHIPPED: its version, its day, and one plain sentence,
 *   2. put what is certainly being built into NEXT. Say what it is and nothing about when.
 *
 * slides.test.ts checks the order, the days and that the sentences fit the screen.
 */
export type Art = "wheel" | "derby" | "swap" | "podium";
export type Shipped = { version: string; day: string; line: string; art?: Art };

export const SHIPPED: readonly [Shipped, ...Shipped[]] = [
  { version: "0.9.50", day: "2026-12-30", line: "A museum and an office to visit, bigger roulette bets, and points for bug reports.", art: "wheel" },
  { version: "0.9.17", day: "2026-12-26", line: "The value of each NFT is shown in dollars and in MON.", art: "podium" },
  { version: "0.9.16", day: "2026-12-26", line: "The DAO page projects each NFT's value from shop sales, step by step.", art: "podium" },
  { version: "0.9.15", day: "2026-12-25", line: "From Monday 28 December, a weekly prize is never higher than what you bet that week.", art: "podium" },
  { version: "0.9.14", day: "2026-12-25", line: "All 421 NFTs wear their new artwork, and every page is tidier, on phones too.", art: "podium" },
  { version: "0.9.13", day: "2026-12-25", line: "Until 1 January 2027, every sPoint you buy brings one real Point with it.", art: "swap" },
  { version: "0.9.12", day: "2026-12-25", line: "The DAO page shows the treasury's live value and the intrinsic value of each NFT.", art: "podium" },
  { version: "0.9.11", day: "2026-12-24", line: "A paid advert says when its spot opens, and follow points count once per X account." },
  { version: "0.9.10", day: "2026-12-24", line: "Play under your Telegram or X name, and see what the whole treasury is worth.", art: "podium" },
  { version: "0.9.9", day: "2026-12-24", line: "Simp mode on the front page, and swapping to MON inside the ATM.", art: "swap" },
  { version: "0.9.8", day: "2026-12-24", line: "Pages keep loading when a Monad server is busy, and votes name the network fee." },
  { version: "0.9.7", day: "2026-12-24", line: "DAO votes can carry answers of your own, once the team opens them.", art: "podium" },
  { version: "0.9.6", day: "2026-12-24", line: "Longer rests between rounds, and slot, roulette and 21 take their time.", art: "wheel" },
  { version: "0.9.5", day: "2026-12-24", line: "The roulette wheel is back on the left, with your bets on the right.", art: "wheel" },
  { version: "0.9.4", day: "2026-12-24", line: "Molandak Derby: a bigger track and a longer race, at the pace you liked.", art: "derby" },
];

export const NEXT: { line: string; note: string; art?: Art } = {
  line: "One Monad world to walk around in, with every game inside.",
  note: "On the plan",
};
