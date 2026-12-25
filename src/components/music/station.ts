/**
 * House radio's programme: names and order only. The notes are in score.ts, which is a good deal
 * bigger and loads with the band when someone presses play. A test keeps the two in step.
 */
export type Listing = { id: string; title: string; mood: string };

export const STATION: readonly Listing[] = [
  { id: "last-call", title: "Last Call at the Velvet Bar", mood: "Lounge jazz" },
  { id: "table-nine", title: "Rain on Table Nine", mood: "Lo-fi" },
  { id: "salt-shade", title: "Salt and Shade", mood: "Slow bossa" },
  { id: "upstairs", title: "Upstairs After Two", mood: "Soft house" },
  { id: "text-you-first", title: "Text You First", mood: "Slow love song" },
  { id: "toll-road", title: "Neon Toll Road", mood: "Synthwave" },
];

export const SONG_IDS: readonly string[] = STATION.map((s) => s.id);
export const listing = (id: string): Listing => STATION.find((s) => s.id === id) ?? STATION[0];
