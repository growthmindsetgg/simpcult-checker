/**
 * Shared by scripts/voice-pack.mjs and its test: the template id the recorded voice uses (FNV-1a
 * of the template text, as core.ts fnv and ui/clips.ts tplId) and the set of ids of every string
 * in the line files, the templates among them.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const LINE_FILES = ["fightLines.ts", "boxingLines.ts", "raceLines.ts", "walkoutLines.ts"].map((f) => join(ROOT, "src/games/arena/commentary", f));

export const fnvHex = (s) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h >>> 0).toString(16).padStart(8, "0");
};

/** the ids of every double-quoted string in the line files (the templates are written that way) */
export function templateIds() {
  const ids = new Set();
  for (const f of LINE_FILES) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) ids.add(fnvHex(JSON.parse(`"${m[1]}"`)));
  }
  return ids;
}
