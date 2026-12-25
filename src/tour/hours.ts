/**
 * The office keeps the visitor's own hours: at work in the day, music and a walk about in the
 * evening, asleep at the desks late at night (with one on the night shift, because someone always
 * is). Pure, so it can be tested; the scene and the page both read it.
 */

export type OfficeMode = "day" | "evening" | "night";
export type SeatState = "working" | "thinking" | "coffee" | "walking" | "dancing" | "sleeping";

/** local hour (0-23) → what the office is up to */
export function officeMode(hour: number): OfficeMode {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 7 && h < 18) return "day";
  if (h >= 18 && h < 23) return "evening";
  return "night";
}

/** what the person at a desk is doing: fixed per seat, so a visit doesn't flicker between states */
const SEATS: Record<OfficeMode, readonly SeatState[]> = {
  day: ["working", "working", "coffee", "thinking", "working", "working"],
  evening: ["dancing", "working", "dancing", "walking", "dancing", "coffee"],
  night: ["sleeping", "sleeping", "working", "sleeping", "sleeping", "sleeping"],
};
export function seatState(mode: OfficeMode, seat: number): SeatState {
  const s = SEATS[mode];
  return s[((seat % s.length) + s.length) % s.length];
}

/** the emoji over a head for each state */
export const STATE_EMOJI: Record<SeatState, Emoji> = {
  working: "work",
  thinking: "think",
  coffee: "coffee",
  walking: "music",
  dancing: "music",
  sleeping: "sleep",
};

/** every emoji the scene can draw: the visitor's six, then the ones only states use */
export const EMOJI = {
  wave: "👋",
  heart: "❤️",
  laugh: "😂",
  fire: "🔥",
  sleep: "💤",
  work: "💻",
  think: "🤔",
  coffee: "☕",
  music: "🎶",
} as const;
export type Emoji = keyof typeof EMOJI;
/** the visitor's own reactions, in picker order */
export const REACTIONS = ["wave", "heart", "laugh", "fire", "sleep", "work"] as const;
export type Reaction = (typeof REACTIONS)[number];

export const REACTION_LABEL: Record<Reaction, string> = {
  wave: "Wave",
  heart: "Heart",
  laugh: "Laugh",
  fire: "Fire",
  sleep: "Sleep",
  work: "Work",
};

/** the line under the office stop */
export function officeLine(mode: OfficeMode, at: string): string {
  if (mode === "day") return `It's ${at} where you are, so the crew is at work.`;
  if (mode === "evening") return `It's ${at} where you are. Work's done, the music's on.`;
  return `It's ${at} where you are. Everyone's asleep but the night shift.`;
}
