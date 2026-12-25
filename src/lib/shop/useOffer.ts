"use client";

import { useSyncExternalStore } from "react";
import { EDGES, OFFER, offerOn, priceTime } from "./prices";

/** look at least this often: a timer can stand still while the computer sleeps, and then fires hours late */
const LONGEST = 60_000;

/**
 * One clock for everyone who reads it: `read` says what a moment is worth, `wait` how long until that
 * can change. It rests while the tab is hidden and stops with its last reader.
 */
function clock(read: (now: number) => number, wait: (now: number) => number) {
  const readers = new Set<() => void>();
  let value: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    clearTimeout(timer);
    const now = Date.now();
    const was = value;
    value = read(now);
    const ms = wait(now);
    if (!document.hidden && ms < Infinity) timer = setTimeout(look, Math.min(ms, LONGEST));
    if (value !== was) readers.forEach((tell) => tell());
  };
  return {
    read: () => (value ??= read(Date.now())),
    subscribe(tell: () => void) {
      readers.add(tell);
      if (readers.size === 1) {
        document.addEventListener("visibilitychange", look);
        look();
      }
      return () => {
        readers.delete(tell);
        if (readers.size) return;
        document.removeEventListener("visibilitychange", look);
        clearTimeout(timer);
        value = undefined;
      };
    },
  };
}

/** whole seconds left, 0 while the offer isn't running */
const secondsLeft = (now: number) => (offerOn(now) ? Math.ceil((OFFER.until - now) / 1_000) : 0);
const seconds = clock(
  secondsLeft,
  (now) => (now >= OFFER.until ? Infinity : now < OFFER.from ? OFFER.from - now : (OFFER.until - now) % 1_000 || 1_000),
);

const edge = clock(priceTime, (now) => Math.min(...EDGES.filter((at) => at > now)) - now);

const nothing = () => null;

/** the seconds left: null until the page has mounted, then ticking */
export function useOffer(): number | null {
  return useSyncExternalStore<number | null>(seconds.subscribe, seconds.read, nothing);
}

/** the time left in words, null until mounted: draws again only when the words change */
export function useTimeLeft(write: (left: number) => string): string | null {
  return useSyncExternalStore<string | null>(seconds.subscribe, () => write(seconds.read()), nothing);
}

/** as wide as those words are now, with only zeros in it: keeps their place until the page has mounted */
export const timePlace = (write: (left: number) => string): string => write(secondsLeft(Date.now())).replace(/\d/g, "0");

/** whether the offer runs: draws again only when that changes. `seed` is what the server said */
export function useOfferOn(seed = false): boolean {
  return useSyncExternalStore(edge.subscribe, () => offerOn(edge.read()), () => seed);
}

/** priceTime(), kept up to date. `seed` is what the server said, so the first paint matches its page */
export function usePriceTime(seed?: number): number {
  return useSyncExternalStore(edge.subscribe, edge.read, () => seed ?? priceTime());
}

export const timeParts = (left: number) => ({
  days: Math.floor(left / 86_400),
  hours: Math.floor(left / 3_600) % 24,
  minutes: Math.floor(left / 60) % 60,
  seconds: left % 60,
});

/** the biggest `units` that count, all but the first with two digits so nothing moves while it ticks */
function written(left: number, units: number): string {
  const { days, hours, minutes, seconds: rest } = timeParts(left);
  const first = days ? 0 : hours ? 1 : 2;
  return [days, hours, minutes, rest]
    .map((n, i) => `${i > first ? String(n).padStart(2, "0") : n}${"dhms"[i]}`)
    .slice(first, first + units)
    .join(" ");
}
/** "6d 18h 19m 42s" */
export const longTime = (left: number): string => written(left, 4);
/** "6d 18h", under a day "18h 19m", under an hour "19m 42s" */
export const shortTime = (left: number): string => written(left, 2);

const end = new Date(OFFER.until);
/** "1 January 2027, 00:00 UTC" */
export const OFFER_ENDS = `${end.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}, ${end.toISOString().slice(11, 16)} UTC`;
