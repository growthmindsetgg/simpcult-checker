import "server-only";
import type { KV } from "@/lib/server/store";
import { FINAL_STAKES, liveBetsKey, parseField } from "./core";
import { LIVE, LIVE_GAMES, slotAt, slotInfo, type LiveGame } from "./schedule";
import type { LiveBetRecord } from "./types";

/**
 * Which wallets played the same live rounds in a week, and on which sides: shown to an admin next to
 * the weekly board's list (Admin → Prizes). It changes nothing by itself.
 *
 * A round's stakes stay in the store for 7 days, so they are added up as the week goes: one record per
 * week holds the running counts and, for each game, the last round counted. Counts and position are
 * written together, so a scan that is cut short or runs twice at once never counts a round twice.
 */

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const KEEP_SEC = 60 * 86_400;
/** rounds read at once, per game */
const CHUNK = 60;
/** a round is read once its show and settlement are well over */
const REST_MS = 60_000;
/** past this many pairs the ones that met least are dropped, so the record stays small */
const MAX_PAIRS = 5_000;

/**
 * Two wallets' counts: fights both backed someone in, fights they backed different fighters in, what
 * the first and the second wallet made in those; then the same four for the Derby, where a field of
 * runners makes different picks ordinary.
 */
type Counts = [number, number, number, number, number, number, number, number];

type SharedWeek = {
  week: string;
  at: number;
  /** each game's last round counted */
  upTo: Record<LiveGame, number>;
  addrs: string[];
  /** live rounds played, by position in `addrs` */
  rounds: number[];
  /** "i.j" (positions in `addrs`, i < j) */
  pairs: Record<string, Counts>;
};

export type SharedWith = {
  address: string;
  /** fights both had a stake in */
  fights: number;
  /** of those, fights they backed different fighters in */
  against: number;
  /** what this wallet made in the `against` fights (wins less stakes), and what the other made */
  net: number;
  otherNet: number;
  races: number;
  racesApart: number;
  /** often enough on different sides to be worth a look */
  often: boolean;
};
export type SharedReport = {
  /** live rounds counted so far in the week, and whether every finished one is in */
  upToDate: boolean;
  at: number;
  wallets: Record<string, { rounds: number; with: SharedWith[] }>;
};

const keyOf = (week: string) => `live:shared:${week}`;
const isOften = (fights: number, against: number) => against >= 10 && against / fights >= 0.75;

/** the game's rounds whose bets close within the week: the first, and the last one */
function roundsOf(game: LiveGame, start: number): [number, number] {
  const from = (t: number) => {
    let k = Math.max(0, slotAt(game, t) - 2);
    while (slotInfo(game, k).lockAt < t) k++;
    return k;
  };
  return [from(Math.max(start, LIVE.epoch)), from(start + WEEK) - 1];
}

/** one round's bettors: the side each backed most, and what its stakes made; null while a stake is undecided */
function sidesOf(bets: Record<string, LiveBetRecord>): Map<string, { pick: number; net: number }> | null {
  const by = new Map<string, { net: number; on: Map<number, number> }>();
  for (const [field, b] of Object.entries(bets)) {
    if (!FINAL_STAKES.has(b.status)) return null;
    // sPoints stakes are off the weekly board, so they say nothing about who climbs it together
    if (b.status !== "settled" || b.sp) continue;
    const { addr } = parseField(field);
    const w = by.get(addr) ?? { net: 0, on: new Map<number, number>() };
    w.net += (b.win ?? 0) - b.stake;
    w.on.set(b.pick, (w.on.get(b.pick) ?? 0) + b.stake);
    by.set(addr, w);
  }
  return new Map([...by].map(([addr, w]) => [addr, { net: w.net, pick: [...w.on].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0] }]));
}

function count(s: SharedWeek, place: Map<string, number>, game: LiveGame, sides: Map<string, { pick: number; net: number }>) {
  const at = game === "molandak-race" ? 4 : 0;
  const here = [...sides].map(([addr, side]) => {
    let i = place.get(addr);
    if (i === undefined) {
      i = s.addrs.push(addr) - 1;
      s.rounds.push(0);
      place.set(addr, i);
    }
    s.rounds[i]++;
    return { i, ...side };
  });
  here.sort((a, b) => a.i - b.i);
  for (let x = 0; x < here.length; x++)
    for (let y = x + 1; y < here.length; y++) {
      const [a, b] = [here[x], here[y]];
      const c = (s.pairs[`${a.i}.${b.i}`] ??= [0, 0, 0, 0, 0, 0, 0, 0]);
      c[at]++;
      if (a.pick === b.pick) continue;
      c[at + 1]++;
      c[at + 2] += a.net;
      c[at + 3] += b.net;
    }
}

function trim(s: SharedWeek) {
  const all = Object.entries(s.pairs);
  if (all.length <= MAX_PAIRS) return;
  all.sort(([, a], [, b]) => b[1] - a[1] || b[0] + b[4] - a[0] - a[4]);
  s.pairs = Object.fromEntries(all.slice(0, MAX_PAIRS));
}

/** add the week's finished rounds not counted yet, for up to `budgetMs`; the next call goes on from there */
export async function scanSharedRounds(store: KV, week: string, opts: { now?: number; budgetMs?: number } = {}): Promise<{ state: SharedWeek; upToDate: boolean }> {
  const now = opts.now ?? Date.now();
  const until = Date.now() + (opts.budgetMs ?? 20_000);
  const start = Date.parse(`${week}T00:00:00Z`);
  const span = Object.fromEntries(LIVE_GAMES.map((g) => [g, roundsOf(g, start)])) as Record<LiveGame, [number, number]>;
  const state: SharedWeek = (await store.get<SharedWeek>(keyOf(week))) ?? {
    week,
    at: 0,
    upTo: Object.fromEntries(LIVE_GAMES.map((g) => [g, span[g][0] - 1])) as Record<LiveGame, number>,
    addrs: [],
    rounds: [],
    pairs: {},
  };
  const place = new Map(state.addrs.map((a, i) => [a, i]));
  const over = (g: LiveGame, slot: number) => slot <= span[g][1] && slotInfo(g, slot).closeAt + REST_MS <= now;
  const waiting = new Set<LiveGame>();
  for (;;) {
    const batch = LIVE_GAMES.flatMap((game) => {
      const slots: { game: LiveGame; slot: number }[] = [];
      if (waiting.has(game)) return slots;
      for (let slot = state.upTo[game] + 1; slots.length < CHUNK && over(game, slot); slot++) slots.push({ game, slot });
      return slots;
    });
    if (!batch.length) return { state, upToDate: !waiting.size };
    if (state.at && Date.now() >= until) return { state, upToDate: false };
    const bets = await Promise.all(batch.map((r) => store.hgetall<LiveBetRecord>(liveBetsKey(r.game, r.slot))));
    let moved = false;
    batch.forEach(({ game, slot }, i) => {
      if (waiting.has(game)) return;
      const sides = sidesOf(bets[i] ?? {});
      // not settled yet: come back to it, but never hold up the rest of the week for more than a day
      if (!sides && slotInfo(game, slot).lockAt > now - DAY) return void waiting.add(game);
      if (sides?.size) count(state, place, game, sides);
      state.upTo[game] = slot;
      moved = true;
    });
    if (!moved) continue;
    trim(state);
    state.at = now;
    await store.set(keyOf(week), state, KEEP_SEC);
  }
}

/** for each wallet asked about: its live rounds in the week, and the few wallets it met most on the other side */
export async function sharedRounds(store: KV, week: string, addresses: string[], opts: { now?: number; budgetMs?: number; top?: number } = {}): Promise<SharedReport> {
  const { state, upToDate } = await scanSharedRounds(store, week, opts);
  const want = new Map<number, SharedWith[]>();
  const place = new Map(state.addrs.map((a, i) => [a, i]));
  for (const a of addresses) if (place.has(a)) want.set(place.get(a)!, []);
  for (const [key, c] of Object.entries(state.pairs)) {
    const [i, j] = key.split(".").map(Number);
    const base = { fights: c[0], against: c[1], races: c[4], racesApart: c[5], often: isOften(c[0], c[1]) };
    want.get(i)?.push({ address: state.addrs[j], ...base, net: c[2], otherNet: c[3] });
    want.get(j)?.push({ address: state.addrs[i], ...base, net: c[3], otherNet: c[2] });
  }
  const wallets: SharedReport["wallets"] = {};
  for (const a of addresses) {
    const i = place.get(a);
    const met = (i !== undefined && want.get(i)) || [];
    met.sort((x, y) => Number(y.often) - Number(x.often) || y.against - x.against || y.fights - x.fights || (x.address < y.address ? -1 : 1));
    wallets[a] = { rounds: i === undefined ? 0 : state.rounds[i], with: met.slice(0, opts.top ?? 3) };
  }
  return { upToDate, at: state.at, wallets };
}
