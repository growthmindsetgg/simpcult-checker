/**
 * Who wears what. The team's colours come from their own profile pictures (which they wear as their
 * masks); the dealers match the tables, the crew the office.
 */
import type { Outfit } from "./figure";

type Dress = Omit<Outfit, "mask" | "face" | "cell"> & { strap: string };

/** by handle, in lower case */
const TEAM: Record<string, Dress> = {
  // a purple creature in a purple bucket hat, on yellow with gold coins: his head is his own (figure.ts)
  cryptodurgesh: { skin: "#7440c4", top: "hoodie", cloth: "#6a3df0", trim: "#4a22b8", under: "#ffd34d", pop: "#ffc62e", legs: "#2b2354", shoe: "#ffc62e", sole: "#fff4e0", toe: "#fff4e0", head: "bucket", hair: "#3a1d8a", hat: "#7d4dff", strap: "#ffc62e" },
  // no picture to go by: the house's own pink and gold, tailored
  "0xlive2own": { skin: "#f6dc95", top: "blazer", cloth: "#e0218a", trim: "#8c0f5a", under: "#fff1dc", pop: "#ffd27a", legs: "#371347", shoe: "#fff1dc", sole: "#ffd27a", toe: "#ffe9c4", head: "swept", hair: "#2a1238", strap: "#8c0f5a" },
  // a lit Christmas tree with its gold star
  lambe1981: { skin: "#f6dc95", top: "coat", cloth: "#17764a", trim: "#fff3df", under: "#fff3df", pop: "#e2323f", legs: "#4a4766", shoe: "#8a4b26", sole: "#f3dcb8", toe: "#75391a", gloves: "#e2323f", head: "beanie", hair: "#5b2f1c", hat: "#1f8f5a", band: "#fff3df", strap: "#e2323f" },
  // a lavender frog in a magenta cap and a navy hoodie
  dexdev33: { skin: "#c9b6ff", top: "hoodie", cloth: "#2a2f7c", trim: "#1b1e58", under: "#f3ecff", pop: "#ff4fb4", legs: "#a99be6", shoe: "#fbf7ff", sole: "#ff4fb4", toe: "#e9dfff", head: "cap", hair: "#6d5bc9", hat: "#e91e93", band: "#c4107a", strap: "#fbf7ff" },
};
const ORDER = ["cryptodurgesh", "0xlive2own", "lambe1981", "dexdev33"] as const;
export const dressOf = (handle: string, i: number): Dress => TEAM[handle.replace(/^@/, "").toLowerCase()] ?? TEAM[ORDER[i % 4]];

const HAIR = ["#2b1320", "#5b2f1c", "#1c1030", "#c98a3a", "#40204f", "#7a2f2a"] as const;
const SHIRTS = [
  ["#ff5fb8", "#c4167f", "#fff0fa"],
  ["#7a5cff", "#4b2fc4", "#ffd27a"],
  ["#f1e4cc", "#d9a845", "#ff3fae"],
  ["#2fae92", "#1a7a66", "#fff4e4"],
  ["#e0ab42", "#a9741c", "#5b2fd0"],
  ["#c4167f", "#7d0c50", "#ffd27a"],
] as const;

export function crewDress(k: number, skin: string): Omit<Outfit, "cell"> {
  const [cloth, trim, pop] = SHIRTS[k % 6];
  const head = (["bob", "bun", "crop", "bun", "bob", "crop"] as const)[k % 6];
  return { skin, top: k % 3 === 1 ? "hoodie" : "tee", cloth, trim, under: "#fff0dc", pop, legs: k % 2 ? "#2f2a6a" : "#46347e", shoe: k % 2 ? "#fff4e4" : "#ff5fb8", sole: "#fff4e4", toe: "#fff4e4", head, hair: HAIR[k % 6], phones: head === "bob" ? "#ff5fb8" : undefined };
}
export function dealerDress(k: number, skin: string): Omit<Outfit, "cell"> {
  return { skin, top: "vest", cloth: "#5a1c8c", trim: "#3a0f60", under: "#fff6ea", pop: "#ff3f9f", legs: "#241043", shoe: "#1a0c30", sole: "#0f071f", toe: "#2a1450", head: k ? "crop" : "bun", hair: HAIR[(k + 4) % 6] };
}
