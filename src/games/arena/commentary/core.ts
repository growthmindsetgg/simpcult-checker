/**
 * The commentary engine's shared parts: the call type, the seed, the template dealer, the
 * speaking-time estimate and the scheduler. Pure and isomorphic (no React, no three, no DOM).
 *
 * How a show's calls are made (race.ts, fight.ts):
 *  1. detect the moments worth a line from the show's own clock (raceFrame / fightPlan), each a
 *     Slot: when, how important, how long it may wait, and a `write(at)` that reads the show AT
 *     THAT MOMENT and returns the facts for the line (or null when the moment has passed);
 *  2. schedule: the most important slots are placed first, each at its moment or a little later
 *     (re-written at the later time, so a deferred "X leads" is still true on air), never over
 *     another line, so important moments pre-empt chatter and nothing piles up; and each with the
 *     silence its moment wants around it (COMMENTARY.rhythm: a big call goes straight in and the
 *     crowd has the beat after it, chatter only goes into a real lull);
 *  3. write: in time order, each placed line deals a template from its pool (a per-show shuffled
 *     deck, so lines don't repeat within a show and vary between shows), preferring the lines
 *     written for the moment's intensity (see `dealer`), fills in the names and numbers, and gets
 *     its speaking time.
 * Lines about the viewer's pick are added last, only into silence, so a pick never changes the
 * lines everyone else hears.
 *
 * How hot each moment is (its Intensity) is decided by the slot's draft at the moment it is said,
 * from the tables in config.ts (COMMENTARY.intensity), not from its priority: priority says which
 * line wins the air, intensity how the caller says it.
 */
import { COMMENTARY } from "./config";

export type CallKind =
  // the race
  | "off"
  | "early"
  | "order"
  | "lead"
  | "duel"
  | "pass"
  | "move"
  | "gap"
  | "closing"
  | "bunch"
  | "lap"
  | "bell"
  | "turn"
  | "straight"
  | "surge"
  | "fade"
  | "nearLine"
  | "photo"
  | "line"
  | "result"
  | "placings"
  // the fight
  | "intro"
  | "round"
  | "feel"
  | "big"
  | "combo"
  | "slip"
  | "whiff"
  | "block"
  | "land"
  | "clinch"
  | "taunt"
  | "control"
  | "hurt"
  | "stats"
  | "tenSecs"
  | "down"
  | "up"
  | "roundEnd"
  // the long breaks between rounds: the replay of the round's best moment, and the corners clearing
  | "rest"
  | "ko"
  | "winner"
  | "replay"
  | "verdict"
  // the boxing booth's own colour: the referee's count over a knockdown, the booth's scorecard, the jab
  | "count"
  | "card"
  | "jab"
  // Chog Fight v3: wrestling, flying moves, the pin, the decision
  | "takedown"
  | "stuffed"
  | "ground"
  | "flying"
  | "cover"
  | "nearFall"
  | "pin"
  | "distance"
  | "judges"
  | "scorecard"
  | "suspense"
  | "raise"
  // Chog Fight v6: climbing the corner for a move off the top rope
  | "climb"
  // the two-person booth (booth.ts): the analyst's own lines, and the play-by-play handing over
  | "colour"
  | "throw"
  // a power boost from the crowd (boost.ts), said whenever the live show wires it in
  | "boost"
  // either
  | "pick";

/**
 * Who says a line (the two-person booth, booth.ts): the play-by-play calls the action, the colour
 * commentator (the analyst) adds the why, the momentum and the crowd between the action.
 */
export type Voice = "pbp" | "colour";
/**
 * How the voice delivers a line, the voice build's main dial (COMMENTARY.booth.takeoverPools,
 * booth.ts energyOf): calm, the normal run of play (tiers 0 and 1); build, something big is happening
 * (tier 2); peak, the big moments only (tier 3, and a takeover). The analyst is never at peak.
 */
export type Energy = "calm" | "build" | "peak";

/**
 * How hot a line is delivered (the voice's pace, pitch and loudness, the crowd under it and the
 * ticker's look: ui/speech.ts, ui/Commentary.tsx):
 *  0 steady   – informative, the normal run of play (positions, the feel-out, stats)
 *  1 lifted   – something is building (a move, closing in, a good shot, a lead change brewing)
 *  2 surge    – a takeover: the lead changes hands, a big shot, a combination, a late charge
 *  3 peak     – the biggest moments: the finish, a photo, a knockdown, the KO, the result
 */
export type Intensity = 0 | 1 | 2 | 3;
/** a line's intensity when neither its slot nor its draft sets one (every engine slot does): by how important the moment is */
export const intensityOf = (priority: number): Intensity => (priority >= 9 ? 3 : priority >= 7 ? 2 : priority >= 5 ? 1 : 0);

/**
 * A moment's tier in a COMMENTARY.intensity table: one tier, or one per phase of the show (a
 * race: the first lap, the running, from the final turn; a fight: round one, the middle round,
 * the last round).
 */
export type Heat = Intensity | readonly [Intensity, Intensity, Intensity];
export type HeatTable = Readonly<Record<string, Heat>>;
/**
 * The tier for `key` (a pool, or a pool with a context after a colon: "gap:wide") in `phase`
 * (0..2). A key the table lacks falls back to its pool ("gap:wide" → "gap"), then to its parent
 * pool ("turn.wide" → "turn"), then to 1; the commentary test checks every pool has its own.
 */
export function heatOf(table: HeatTable, key: string, phase: 0 | 1 | 2 = 1): Intensity {
  let k = key;
  for (;;) {
    const h = table[k];
    if (h !== undefined) return typeof h === "number" ? h : h[phase];
    if (k.includes(":")) k = k.slice(0, k.indexOf(":"));
    else if (k.includes(".")) k = k.slice(0, k.lastIndexOf("."));
    else return 1;
  }
}

export type Call = {
  /** show ms the line starts */
  at: number;
  /** the line, in plain English */
  text: string;
  kind: CallKind;
  /** 0 colour … 10 the result: the voice lets a higher one cut in */
  priority: number;
  /** how hot it's delivered (see Intensity) */
  intensity: Intensity;
  /** ms it takes to say (estimate, on the show clock): the next line never starts before at + hold */
  hold: number;
  /** the pool the line was dealt from (raceLines.ts, fightLines.ts, boxingLines.ts, walkoutLines.ts) */
  pool?: string;
  /** the entrant the line is mainly about, and a second one (the one passed, the one chasing…) */
  lane?: number;
  other?: number;
  /** the gap or margin the line states, in lengths (races) */
  lengths?: number;
  /** a place the line states (0 = first) */
  place?: number;
  /** the line is about the viewer's pick */
  pick?: true;
  /**
   * The two-person booth (booth.ts): who says it, their name, and the delivery. Every call the
   * engine makes has all three (raceCalls, fightCalls, walkoutCalls); optional on the type only
   * so a hand-made call (a test, the voice's own preview) still type-checks.
   */
  voice?: Voice;
  speaker?: string;
  energy?: Energy;
};

export type CommentaryOpts = {
  /** the viewer's entrant (-1 or absent: none); a few lines mention it */
  pick?: number;
  /**
   * every entrant the viewer backs (up to three, `pick` among them): the closing line, after the
   * result, is about the best of them, so a win on any selection is called a win
   */
  picks?: readonly number[];
  /** the show's speed (1 live; reduced motion runs the show faster): lines are spaced in real time */
  pace?: number;
  /** races: the whole distance in lengths (the scene's track; COMMENTARY.race.lengthsPerRace by default) */
  lengthsPerRace?: number;
  /**
   * the live round's number: consecutive rounds are dealt different lines (see `dealer`), so a room
   * that watches show after show rarely hears one twice. Public, and the same for everyone in the
   * round; absent (a solo show, a replay): the show's own seed alone.
   */
  slot?: number;
};

export type Vars = Record<string, string | undefined>;
/** what a slot says, before a template is chosen (`kind` overrides the slot's: a lead change that turns out level is a "duel") */
export type Draft = { pool: string; vars: Vars; kind?: CallKind; lane?: number; other?: number; lengths?: number; place?: number; intensity?: Intensity; voice?: Voice };
export type Slot = {
  at: number;
  kind: CallKind;
  priority: number;
  /** how hot the line is delivered (the draft may override; default: intensityOf(priority)) */
  intensity?: Intensity;
  /** how much later (ms) it may start when the moment is taken */
  defer?: number;
  /** lines with the same key (e.g. one runner's surges) are kept `keyGap` ms apart */
  key?: string;
  keyGap?: number;
  /** only lines this short (ms, real time) */
  maxMs?: number;
  /** the silence it needs around it (real ms, [least, most]; default: by its priority, COMMENTARY.rhythm.air) */
  air?: readonly [number, number];
  /** the facts at show ms `at`, or null when there's nothing true to say then */
  write: (at: number) => Draft | null;
  /**
   * told when the slot gets its air (at, and the draft it will say). Slots are placed most
   * important first, then in time order, so the write of a later slot of the same priority sees
   * what the earlier ones placed: how a line can depend on what was said before it.
   */
  onPlace?: (at: number, draft: Draft) => void;
};
/** each pool's templates */
export type Pools = Readonly<Record<string, readonly string[]>>;
/** the tier each template was written for, per pool (pool → template → tier) */
export type Tiers = Readonly<Record<string, Readonly<Record<string, Intensity>>>>;
/** pools as they're written in the line files: each pool's templates by the tier they were written for */
export type Bank = Readonly<Record<string, Readonly<Partial<Record<Intensity, readonly string[]>>>>>;

/** a bank as the dealer reads it: the templates of each pool (tier 0 first), and each one's tier */
export function tiered(bank: Bank): { lines: Record<string, string[]>; tiers: Tiers } {
  const lines: Record<string, string[]> = {};
  const tiers: Record<string, Record<string, Intensity>> = {};
  for (const [pool, byTier] of Object.entries(bank)) {
    lines[pool] = [];
    tiers[pool] = {};
    for (const t of [0, 1, 2, 3] as const) {
      for (const text of byTier[t] ?? []) {
        lines[pool].push(text);
        tiers[pool][text] = t;
      }
    }
  }
  return { lines, tiers };
}

/* ── seed and dealing ─────────────────────────────────────────────────────────────────── */

/** FNV-1a over a string */
export function fnv(s: string, h = 0x811c9dc5): number {
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** a show's seed: a hash of its numbers (every viewer computes the same) */
export function seedOf(script: unknown): number {
  return fnv(JSON.stringify(script));
}

/** mulberry32 */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOLE = /\{([A-Za-z]+)\}/g;
/** the placeholders a template needs (lower-cased: {Gap} needs `gap`) */
export const needs = (t: string): string[] => [...t.matchAll(HOLE)].map((m) => m[1][0].toLowerCase() + m[1].slice(1));
const fits = (t: string, v: Vars) => needs(t).every((k) => v[k] !== undefined && v[k] !== "");

/** fill a template: {name} → vars.name; {Name} capitalises the value's first letter */
export function fill(t: string, v: Vars): string {
  return t.replace(HOLE, (_, k: string) => {
    const key = k[0].toLowerCase() + k.slice(1);
    const val = v[key] ?? "";
    return k[0] === k[0].toUpperCase() && k[0] !== k[0].toLowerCase() ? val.charAt(0).toUpperCase() + val.slice(1) : val;
  });
}

/**
 * Per pool, a deck of its templates shuffled by the show's seed, dealt in order, skipping ones
 * whose facts are missing or that run too long. A template is used at most once per show (null
 * when the pool has nothing left that fits: the line is dropped rather than repeated).
 *
 * Per-tier dealing: asked for a moment of intensity `want`, the dealer deals the first line in
 * deck order written for that tier (`tiers`). When fewer than COMMENTARY.intensity.minTierLines
 * of that tier are left that fit, the lines one tier either side join in (still in deck order),
 * then two tiers, and so on: the moment gets its own heat when the pool has it, the nearest heat
 * when it hasn't, and a thin tier is never dealt the same line show after show. It's an order of
 * preference, never a filter: if any line of the pool fits, one is dealt. A template with no
 * tier (a line swapped in at runtime) counts as any tier.
 *
 * Per-round dealing: with a live round's number (`slot`), each pool is cut into ROTATION hands (the
 * same cut for every show) and round n deals from hand n first, then from the hand heard longest
 * ago: a line said in one show is the last choice of the next two. Again an order, never a filter.
 */
export function dealer(pools: Pools, seed: number, tiers?: Tiers, slot?: number) {
  const minTier = COMMENTARY.intensity.minTierLines;
  const hands = new Map<string, Map<string, number>>();
  /** how long ago (0 = longest, or never) the hand of `t` was dealt, for this round */
  const heardAgo = (pool: string, t: string): number => {
    if (slot === undefined) return 0;
    let h = hands.get(pool);
    if (!h) {
      // cut per tier, so every hand has its share of each heat
      h = new Map();
      const r = rng(fnv(pool, 0x5eed));
      for (const tier of [0, 1, 2, 3, undefined]) {
        const ls = (pools[pool] ?? []).filter((x) => tiers?.[pool]?.[x] === tier);
        for (let i = ls.length - 1; i > 0; i--) {
          const j = Math.floor(r() * (i + 1));
          [ls[i], ls[j]] = [ls[j], ls[i]];
        }
        ls.forEach((x, i) => h!.set(x, i % ROTATION));
      }
      hands.set(pool, h);
    }
    // 0: this round's own hand; then the ones before it, the most recent last
    return ((((h.get(t) ?? 0) - slot) % ROTATION) + ROTATION) % ROTATION;
  };
  const used = new Set<string>();
  const decks = new Map<string, { order: number[]; next: number }>();
  const deck = (pool: string) => {
    let d = decks.get(pool);
    if (!d) {
      const n = pools[pool]?.length ?? 0;
      const order = Array.from({ length: n }, (_, i) => i);
      const r = rng(fnv(pool, seed));
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      d = { order, next: 0 };
      decks.set(pool, d);
    }
    return d;
  };
  /** the next template of `pool` that has its facts, takes at most `maxMs` to say and is nearest the tier `want` */
  return (pool: string, vars: Vars, maxMs = Infinity, want?: Intensity): string | null => {
    const list = pools[pool];
    if (!list?.length) return null;
    const d = deck(pool);
    const tierOf = tiers?.[pool];
    // what's left that fits, in deck order from where the deck is: [k, template, its text, |tier - want|]
    const ok: [number, string, string, number][] = [];
    for (let k = 0; k < d.order.length; k++) {
      const t = list[d.order[(d.next + k) % d.order.length]];
      if (used.has(t) || !fits(t, vars)) continue;
      const text = fill(t, vars);
      if (speakMs(text) > maxMs + 0.5 || text.length > COMMENTARY.maxChars) continue;
      const tier = tierOf?.[t];
      ok.push([k, t, text, want === undefined || tier === undefined ? 0 : Math.abs(tier - want)]);
    }
    if (!ok.length) return null;
    // the moment's own tier, widened a step at a time while it has fewer than minTier lines left
    const need = Math.min(minTier, ok.length);
    let r = 0;
    while (ok.filter((x) => x[3] <= r).length < need) r++;
    const near = ok.filter((x) => x[3] <= r);
    const hand = Math.min(...near.map((x) => heardAgo(pool, x[1])));
    const [k, t, text] = near.find((x) => heardAgo(pool, x[1]) === hand)!;
    d.next = (d.next + k + 1) % d.order.length;
    used.add(t);
    return text;
  };
}

/** hands each pool is cut into for the live rounds (see `dealer`) */
const ROTATION = 4;

/** how long each of a pool's usable lines takes to say with these facts (ms, longest first) */
export function lengthsOf(pools: Pools, pool: string, vars: Vars): number[] {
  const out: number[] = [];
  for (const t of pools[pool] ?? []) if (fits(t, vars)) out.push(speakMs(fill(t, vars)));
  return out.sort((a, b) => b - a);
}

/** the longest a pool's lines run with these facts (ms) */
export const longest = (pools: Pools, pool: string, vars: Vars): number => lengthsOf(pools, pool, vars)[0] ?? 0;

/* ── speaking time ────────────────────────────────────────────────────────────────────── */

/** about how long (ms, real time) the voice takes to say `text` */
export function speakMs(text: string): number {
  const S = COMMENTARY.speech;
  const words = text.split(/\s+/).filter(Boolean).length;
  const stops = (text.match(/[.!?](?=\s|$)/g) ?? []).length;
  const commas = (text.match(/[,;:—]/g) ?? []).length;
  const dots = (text.match(/…/g) ?? []).length;
  return Math.round(S.baseMs + words * S.wordMs + Math.max(0, stops - 1) * S.stopMs + commas * S.commaMs + dots * S.ellipsisMs);
}

/* ── numbers in words ─────────────────────────────────────────────────────────────────── */

const NUM = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const TEENS = ["thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENTHS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
/** a number as it is said: 4 → "four", 27 → "twenty-seven" (0 to 99; anything else as digits) */
export const numWord = (n: number): string =>
  !Number.isInteger(n) || n < 0 || n > 99 ? String(n) : (NUM[n] ?? TEENS[n - 13] ?? `${TENTHS[Math.floor(n / 10)]}${n % 10 ? `-${NUM[n % 10]}` : ""}`);
const ORD = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];
/** 0 → "first" */
export const ordWord = (k: number) => ORD[k] ?? `${k + 1}th`;

/* ── the scheduler ────────────────────────────────────────────────────────────────────── */

/** `book`: the show ms reserved for it (its longest line that fits there); `air`: the silence it needs around it (real ms) */
type Placed = { at: number; slot: Slot; draft: Draft; book: number; air: number };

const RH = COMMENTARY.rhythm;
/** a value in a [least, most] range, for a draw 0..1 */
export const within = (range: readonly [number, number] | readonly number[], x: number) => range[0] + (range[1] - range[0]) * x;
/** which of COMMENTARY.rhythm.air a slot gets */
export const airClass = (s: Pick<Slot, "priority" | "kind">): "ritual" | "big" | "play" | "chat" =>
  RH.ritualKinds.includes(s.kind) ? "ritual" : s.priority >= RH.bigAt ? "big" : s.priority <= RH.chatAt && !RH.playKinds.includes(s.kind) ? "chat" : "play";
/** kinds whose moment is a blow or a move: their call lags it by a hair (COMMENTARY.rhythm.lagMs) */
const LAGS: ReadonlySet<CallKind> = new Set(["big", "combo", "land", "slip", "whiff", "block", "takedown", "stuffed", "flying", "taunt", "clinch", "lead", "pass", "move", "surge"]);

/**
 * Place the slots (most important first) and write the lines (in time order). `end` is the show's
 * length: no line starts before 0 or runs past end + COMMENTARY.tailMs. `tiers`: each template's
 * tier, so a moment is dealt a line written for its heat (dealer). `common`: facts every line may
 * use (the booth's own names, {pbp} and {col}: booth.ts crewVars), under each draft's own.
 */
export function schedule(slots: Slot[], pools: Pools, seed: number, end: number, pace = 1, tiers?: Tiers, common: Vars = {}, round?: number): Call[] {
  const gap = COMMENTARY.gapMs * pace;
  // each slot's own silence, lag and the crowd's beat after it: drawn once per slot, whatever gets placed
  const airRand = rng(fnv("air", seed));
  const drawn = new Map<Slot, { air: number; lag: number; crowd: number }>();
  for (const s of slots) {
    const [x, y, z] = [airRand(), airRand(), airRand()];
    drawn.set(s, { air: within(s.air ?? RH.air[airClass(s)], x), lag: LAGS.has(s.kind) ? Math.min(within(RH.lagMs, y), 0.4 * (s.defer ?? 0)) : 0, crowd: z });
  }
  const kindGap = COMMENTARY.kindGapMs;
  const limit = end + COMMENTARY.tailMs * pace;
  const placed: Placed[] = [];
  const order = slots
    .map((s, i) => ({ s, i }))
    .sort((a, b) => b.s.priority - a.s.priority || a.s.at - b.s.at || a.i - b.i)
    .map((x) => x.s);
  const groupOf = (k: CallKind) => COMMENTARY.kindGroup[k] ?? k;
  const resultLimit = end + Math.max(COMMENTARY.tailMs, COMMENTARY.resultTailMs) * pace;
  /** the silence (show ms) between two neighbours, `a` first: the pickier of the two decides, and a hot line leaves the crowd its beat */
  const between = (a: { slot: Slot; air: number; heat: Intensity }, b: { slot: Slot; air: number; heat: Intensity }): number => {
    const cls = b.slot.air ? "own" : airClass(b.slot);
    if (cls === "ritual") return Math.max(gap, b.air * pace);
    // a big call goes in at its moment: only its own short breath (and the hush before the finish)
    if (cls === "big") return Math.max(gap, (b.slot.priority >= 10 && a.slot.priority < 9 ? RH.hushMs : Math.min(b.air, a.air)) * pace);
    const crowd = b.heat >= 2 ? 0 : within(RH.crowd[a.heat], drawn.get(a.slot)?.crowd ?? 0.5);
    // (chatter wants its quiet before it; the action after it only needs a breath)
    const own = cls === "chat" || cls === "own" ? b.air : airClass(a.slot) === "chat" ? Math.min(a.air, b.air) : b.air;
    return Math.max(gap, own * pace, crowd * pace);
  };
  const heatAt = (s: Slot, d: Draft): Intensity => d.intensity ?? s.intensity ?? intensityOf(s.priority);
  const free = (t: number, book: number, s: Slot, d: Draft) => {
    const me = { slot: s, air: drawn.get(s)!.air, heat: heatAt(s, d) };
    if (t < 0 || t + book > (s.priority >= 10 ? resultLimit : limit)) return false;
    const group = groupOf(s.kind);
    const kg = (kindGap[group] ?? 0) * Math.max(1, pace);
    const keyGap = (s.keyGap ?? 0) * Math.max(1, pace);
    for (const p of placed) {
      const it = { slot: p.slot, air: p.air, heat: heatAt(p.slot, p.draft) };
      if (p.at <= t ? t < p.at + p.book + between(it, me) : p.at < t + book + between(me, it)) return false;
      if (kg && groupOf(p.slot.kind) === group && Math.abs(p.at - t) < kg) return false;
      if (s.key && p.slot.key === s.key && Math.abs(p.at - t) < keyGap) return false;
    }
    return true;
  };
  for (const s of order) {
    const step = 125 * pace;
    const last = s.at + (s.defer ?? 0) * pace;
    search: for (let t = s.at + drawn.get(s)!.lag * pace; t <= last + 1e-6; t += step) {
      const w = s.write(t);
      if (!w) continue;
      const d = { ...w, vars: { ...common, ...w.vars } };
      // the longest line that fits here: a tight moment gets one of the pool's shorter lines
      for (const len of lengthsOf(pools, d.pool, d.vars)) {
        if (len > (s.maxMs ?? Infinity)) continue;
        const book = len * pace;
        if (free(t, book, s, d)) {
          placed.push({ at: Math.round(t), slot: s, draft: d, book, air: drawn.get(s)!.air });
          s.onPlace?.(Math.round(t), d);
          break search;
        }
      }
    }
  }
  placed.sort((a, b) => a.at - b.at || b.slot.priority - a.slot.priority);
  const deal = dealer(pools, seed, tiers, round);
  const calls: Call[] = [];
  for (const p of placed) {
    const intensity = p.draft.intensity ?? p.slot.intensity ?? intensityOf(p.slot.priority);
    const text = deal(p.draft.pool, p.draft.vars, p.book / pace, intensity);
    if (!text) continue;
    const c: Call = {
      at: p.at,
      text,
      kind: p.draft.kind ?? p.slot.kind,
      priority: p.slot.priority,
      intensity,
      hold: Math.round(speakMs(text) * pace),
      pool: p.draft.pool,
    };
    if (p.draft.lane !== undefined) c.lane = p.draft.lane;
    if (p.draft.other !== undefined) c.other = p.draft.other;
    if (p.draft.lengths !== undefined) c.lengths = p.draft.lengths;
    if (p.draft.place !== undefined) c.place = p.draft.place;
    calls.push(c);
  }
  return calls;
}

/**
 * Lines about the viewer's pick, only into silence: after a line of one of `after`'s kinds, when
 * the gap to the next line has room. `write(at)` gives the facts at that moment (and the line's
 * intensity: 1 when the draft sets none). A last one may follow the final line (`closing`: no
 * earlier than `from`, written at its own moment). Base lines are never moved or changed.
 */
export function weavePick(
  calls: Call[],
  pools: Pools,
  seed: number,
  end: number,
  pace: number,
  after: ReadonlySet<CallKind>,
  write: (at: number) => Draft | null,
  closing?: { from: number; write: (at: number) => Draft | null },
  tiers?: Tiers,
): Call[] {
  // (a normal breath either side: a pick line is chatter in somebody else's silence)
  const gap = 280 * pace;
  const limit = end + COMMENTARY.tailMs * pace;
  const deal = dealer(pools, fnv("pick", seed), tiers);
  const out: Call[] = [];
  let lastPick = -Infinity;
  let mentions = 0;
  const make = (at: number, d: Draft, maxMs = Infinity): Call | null => {
    const intensity = d.intensity ?? 1;
    const text = deal(d.pool, d.vars, maxMs, intensity);
    if (!text) return null;
    const c: Call = { at: Math.round(at), text, kind: "pick", priority: 1, intensity, hold: Math.round(speakMs(text) * pace), pick: true, pool: d.pool };
    if (d.lane !== undefined) c.lane = d.lane;
    if (d.place !== undefined) c.place = d.place;
    if (d.lengths !== undefined) c.lengths = d.lengths;
    return c;
  };
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    out.push(c);
    const next = calls[i + 1];
    if (!next || mentions >= COMMENTARY.pick.max || !after.has(c.kind)) continue;
    const at = c.at + c.hold + gap;
    if (at - lastPick < COMMENTARY.pick.spacingMs * pace) continue;
    const d = write(at);
    if (!d) continue;
    const room = Math.min(next.at - gap, limit) - at;
    if (room <= 0) continue;
    const p = make(at, d, room / pace);
    if (!p) continue;
    out.push(p);
    lastPick = at;
    mentions++;
  }
  if (closing && out.length) {
    // the first silence after `from` with room for it (between two lines, or after the last)
    for (let i = 0; i < out.length; i++) {
      const c = out[i];
      const at = Math.max(closing.from, c.at + c.hold + gap);
      const until = Math.min(out[i + 1] ? out[i + 1].at - gap : limit, limit);
      if (until <= at || (out[i + 1] && out[i + 1].at <= closing.from)) continue;
      const d = closing.write(at);
      if (!d) continue;
      const p = make(at, d, (until - at) / pace);
      if (p) {
        out.splice(i + 1, 0, p);
        break;
      }
    }
  }
  return out;
}

/** the index of the line on air at show ms (the last that has started), -1 before the first */
export function callIndexAt(calls: readonly Call[], ms: number): number {
  let lo = 0;
  let hi = calls.length - 1;
  if (hi < 0 || ms < calls[0].at) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (calls[mid].at <= ms) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
