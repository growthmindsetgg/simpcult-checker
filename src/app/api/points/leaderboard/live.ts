/**
 * One leaderboard per instance, shared by every visitor and kept close to live without reading the
 * database faster than it has to: at most every CHECK_MS the top of the ranking is read (one
 * command), and the whole board is built again only when that changed, or after FULL_MS (names and
 * round counts can change without the ranking). Nobody asking means no reads at all.
 *
 * Every command counts against the day's allowance (lib/server/budget.ts), so after DAY_COMMANDS of
 * them in one UTC day an instance looks only every SLOW_MS until the next day.
 */
import { cached } from "@/lib/points/memo";
import { store } from "@/lib/points/store";

export const CHECK_MS = 10_000;
export const FULL_MS = 180_000;
export const SLOW_MS = 60_000;
export const DAY_COMMANDS = 8_000;
/** what one build costs, roughly (lib/points/shared.ts boardView) */
const BUILD_COMMANDS = 6;

type Entry = { checkedAt: number; builtAt: number; top: string; view: unknown; going: Promise<unknown> | null };

let day = "";
let spent = 0;

export async function liveBoard<T>(key: string, rankKey: string, build: () => Promise<T>, now = Date.now()): Promise<T> {
  const e = await cached<Entry>(key, Number.MAX_SAFE_INTEGER, async () => ({ checkedAt: 0, builtAt: 0, top: "", view: null, going: null }));
  if (e.going) return e.going as Promise<T>;
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) [day, spent] = [today, 0];
  if (e.view !== null && now - e.checkedAt < (spent < DAY_COMMANDS ? CHECK_MS : SLOW_MS)) return e.view as T;
  const going = (async () => {
    spent++;
    const top = JSON.stringify(await store().zrevrange(rankKey, 0, 19));
    if (e.view === null || top !== e.top || now - e.builtAt >= FULL_MS) {
      spent += BUILD_COMMANDS;
      e.view = await build();
      e.top = top;
      e.builtAt = now;
    }
    e.checkedAt = now;
    return e.view as T;
  })();
  e.going = going;
  try {
    return await going;
  } finally {
    e.going = null;
  }
}
