/**
 * The house radio's running order, and what the player remembers between visits. Pure, so it can be
 * tested: the player itself (store.ts) owns the clock and the sound.
 */
import { readLink, type Link } from "./links";

/** the order the tracks play in, and where we are in it */
export type Queue = { order: string[]; at: number };

const mix = (ids: readonly string[], rand: () => number) => {
  const a = [...ids];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** a queue starting at `first` (the top of the list when that isn't one of them) */
export function makeQueue(ids: readonly string[], shuffle: boolean, first: string | null, rand: () => number = Math.random): Queue {
  const start = first !== null && ids.includes(first) ? first : ids[0];
  if (!shuffle) return { order: [...ids], at: ids.indexOf(start) };
  return { order: [start, ...mix(ids.filter((i) => i !== start), rand)], at: 0 };
}

export const current = (q: Queue): string => q.order[q.at];

/** the next (+1) or previous (-1) track. It goes round; a shuffled order is mixed again each time round */
export function step(q: Queue, dir: 1 | -1, shuffle: boolean, rand: () => number = Math.random): Queue {
  const n = q.order.length;
  const at = q.at + dir;
  if (at >= 0 && at < n) return { order: q.order, at };
  if (!shuffle || dir < 0 || n < 3) return { order: q.order, at: (at + n) % n };
  // never the same track twice in a row across the join
  const last = q.order[q.at];
  const order = mix(q.order, rand);
  if (order[0] === last) [order[0], order[1]] = [order[1], order[0]];
  return { order, at: 0 };
}

/** jump to one track; the rest keep their order */
export function jump(q: Queue, id: string): Queue {
  const at = q.order.indexOf(id);
  return at < 0 ? q : { order: q.order, at };
}

// ── what is remembered ──────────────────────────────────────────────────────

export const SAVE_KEY = "simp-music-player";

export type LastPick = { kind: "link"; link: Link; name: string } | { kind: "file"; name: string };
export type Saved = {
  volume: number;
  shuffle: boolean;
  /** the house track that was on */
  track: string | null;
  /** what was playing when they left: only house radio picks up again by itself */
  source: "house" | "embed" | "file";
  /** the visitor's own last song (a link plays again with a tap; a file has to be chosen again) */
  last: LastPick | null;
};

export const DEFAULTS: Saved = { volume: 0.6, shuffle: false, track: null, source: "house", last: null };

/** a name shown back to them: one line, no control characters, not endless */
export const cleanName = (v: unknown): string =>
  typeof v === "string"
    ? v
        .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 90)
    : "";

/** anything odd in storage falls back field by field, so one bad value never loses the rest */
export function parseSaved(raw: string | null): Saved {
  if (!raw) return DEFAULTS;
  let v: Record<string, unknown>;
  try {
    const j: unknown = JSON.parse(raw);
    if (typeof j !== "object" || j === null || Array.isArray(j)) return DEFAULTS;
    v = j as Record<string, unknown>;
  } catch {
    return DEFAULTS;
  }
  const vol = typeof v.volume === "number" && Number.isFinite(v.volume) ? Math.min(1, Math.max(0, v.volume)) : DEFAULTS.volume;
  return {
    volume: vol,
    shuffle: v.shuffle === true,
    track: typeof v.track === "string" && /^[a-z-]{1,24}$/.test(v.track) ? v.track : null,
    source: v.source === "embed" || v.source === "file" ? v.source : "house",
    last: parseLast(v.last),
  };
}

function parseLast(v: unknown): LastPick | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const name = cleanName(o.name);
  if (o.kind === "file") return name ? { kind: "file", name } : null;
  if (o.kind !== "link") return null;
  const link = readLink(o.link);
  return link ? { kind: "link", link, name } : null;
}
