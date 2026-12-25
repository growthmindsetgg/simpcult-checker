/**
 * The two lists in the player: ids of Spotify's own pages, nothing copied from them. A song opens in
 * Spotify's player, in plain view, when somebody picks it (docs: developer.spotify.com/documentation/embeds).
 *
 * Every id was checked on 24 December 2026 against Spotify's title and artist. The chart moves: to
 * refresh "Buzzing now", take the week's Billboard Global 200, look each id up on Spotify and change
 * CHART_WEEK with it.
 */
export type Pick = { title: string; artist: string; /** a Spotify track id */ id: string; explicit?: true };

export const CHART_WEEK = "26 December 2026";
/** the chart those ids came from, for the line under the list */
export const CHART = "Billboard Global 200";

export const BUZZING: readonly Pick[] = [
  { title: "Last Christmas", artist: "Wham!", id: "2FRnf9qhLbvw8fu4IBXx78" },
  { title: "All I Want for Christmas Is You", artist: "Mariah Carey", id: "0bYg9bo50gSsH3LtXe2SQn" },
  { title: "Flower In A Hurricane", artist: "Justice, Tame Impala, SZA, King Gizzard & The Lizard Wizard", id: "4HCOHRCSQelz2GPX8iTamO" },
  { title: "Stop The Wedding!", artist: "Ashe", id: "7MOO89Qv9AV7VZkt5mcqA8" },
  { title: "Babydoll", artist: "Jamie Miller", id: "1o9mAOmNm3wT2NdyGV1Ard" },
  { title: "BbY WOW", artist: "KAROL G, Judeline, rusowsky", id: "3h5T5JypYU7huFiVYhv1dr" },
  { title: "Housewife", artist: "Tate McRae", id: "2sFepQNyl1WjpROruP8bJ0" },
  { title: "the cure", artist: "Olivia Rodrigo", id: "55pBIZO1cqoldeqpp5WR7H", explicit: true },
  { title: "Man I Need", artist: "Olivia Dean", id: "1qbmS6ep2hbBRaEZFpn7BX" },
  { title: "Nicole Kidman", artist: "ADÉLA", id: "70cHKK8bHAfJrOGVnfRG9J", explicit: true },
];

/** our own choice for a casino, not a chart */
export const ALL_TIME: readonly Pick[] = [
  { title: "Luck Be A Lady", artist: "Frank Sinatra", id: "46VnIazlvGD1jyy1IygMqz" },
  { title: "Viva Las Vegas", artist: "Elvis Presley", id: "5Q7ayTarb9Tpmkik5cVMug" },
  { title: "The Gambler", artist: "Kenny Rogers", id: "1TG1i6UiMZtMH61eiZVckB" },
  { title: "Poker Face", artist: "Lady Gaga", id: "7zACUQbWQxzT4aER7ityBV", explicit: true },
  { title: "Money, Money, Money", artist: "ABBA", id: "3lKN03PDeBnXZS7sDukRBt" },
  { title: "Ace of Spades", artist: "Motörhead", id: "3vwnRdiNuhB6pYNXhiYeOh" },
  { title: "Ain't That A Kick In The Head", artist: "Dean Martin", id: "5uCqq6xihfaRNRky8wZVO2" },
  { title: "Fly Me To The Moon", artist: "Frank Sinatra, Count Basie", id: "6LidQrb80sf7ADEoC30ajH" },
  { title: "Smooth Operator", artist: "Sade", id: "7pLuEMFougkSHXrPBtNxTR" },
  { title: "Feeling Good", artist: "Nina Simone", id: "12LXz2HixipVtmGYJegsUB" },
];

/**
 * Pages where only our own music (or the visitor's own file) plays. Spotify's terms keep its player
 * out of games, and neither service may be used as background sound, so their players stay on the
 * ordinary pages and a song in a list becomes a plain link here.
 */
export const isGamePage = (path: string | null): boolean => /^\/(games\/[^/]+|tour)(\/|$)/.test(path ?? "");
