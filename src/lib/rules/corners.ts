/**
 * The two corners of every fight (Chog Fight, Moncock Fight), as the bet screens name them. By SIDE,
 * never by contestant: entrant 0 of a fight's lineup is always the RED corner, entrant 1 the BLUE
 * corner. The 3D rings use the same split (ui/three/looks.ts CORNER: side 0 red trim on the left of
 * the shot, side 1 blue on the right; the Chog broadcast plates say "RED CORNER" / "BLUE CORNER"),
 * and a test pins these colours to that file so the cards and the ring can't drift apart.
 *
 * Pure (no React, no CSS): the live room, the solo arena page and the rules text all read it.
 */
export const FIGHT_CORNERS = [
  /** `color`: the corner's own colour (the ring's trim); `ink`: the same corner as readable text on the night background */
  { side: 0, name: "RED CORNER", short: "RED", color: "#d3202f", ink: "#ff8a95" },
  { side: 1, name: "BLUE CORNER", short: "BLUE", color: "#1f5fe0", ink: "#8db4ff" },
] as const;

export type FightCorner = (typeof FIGHT_CORNERS)[number];

/** the corner of entrant `i` in a fight (null for anything but 0 and 1) */
export const cornerOf = (i: number): FightCorner | null => (i === 0 || i === 1 ? FIGHT_CORNERS[i] : null);

/** "RED · Spike" for a fight's entrant `i`; just the name when `fight` is false or `i` isn't a corner */
export function cornerName(i: number, name: string, fight = true): string {
  const c = fight ? cornerOf(i) : null;
  return c ? `${c.short} · ${name}` : name;
}
