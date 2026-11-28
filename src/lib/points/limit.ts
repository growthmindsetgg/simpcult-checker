import "server-only";
import { store } from "./store";
import { K } from "./keys";

/**
 * Fixed-window rate limit on the points store (so its keys share the points
 * prefix and the test harness cleans them up). True while within `max`.
 */
export async function withinLimit(scope: string, addr: string, max: number, windowSec: number): Promise<boolean> {
  const window = Math.floor(Date.now() / (windowSec * 1000));
  const n = await store().incrby(K.rl(scope, addr, window), 1, windowSec + 5);
  return n <= max;
}
