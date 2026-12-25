import { OFFER, offerOn } from "@/lib/shop/prices";

/** whether the offer runs right now: for the server, which decides if a page has room for the strip */
export const offerNow = (): boolean => offerOn(Date.now());

/** set once somebody closes the strip. The server reads it too, so a closed strip never flashes up */
const CLOSED = "simp_offer=closed";
export const stripClosed = (cookies: string): boolean => cookies.split(/;\s*/).includes(CLOSED);
export function keepClosed() {
  document.cookie = `${CLOSED}; path=/; expires=${new Date(OFFER.until).toUTCString()}; samesite=lax`;
}

/** the games, the tour, the ATM itself and the back rooms go without the strip */
const WITHOUT = /^\/(games\/[^/]+|tour|atm|lab|portal\/admin|(dao|shop|treasury)\/setup|treasury\/(key|nfts))(\/|$)/;
export const hasStrip = (path: string): boolean => !WITHOUT.test(path);
