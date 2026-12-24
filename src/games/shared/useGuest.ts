"use client";
/**
 * The guest trial (./guest.ts) for React: one game's stored seat as render state.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useSession } from "@/lib/useSession";
import { GUEST_TRIAL, expireGuestRound, finishGuestRound, guestPhase, guestSeats, guestStoreOf, type GuestGame, type GuestSession } from "./guest";

const noSubscribe = () => () => {};
const none = () => null;
const no = () => false;

/** the guest's seat at `game` (null: none; always null on the server and during hydration) */
export function useGuestSession(game: GuestGame): GuestSession | null {
  const store = guestStoreOf(game);
  return useSyncExternalStore(store.subscribe, store.get, none);
}

/** this browser can keep a guest try (trial on, storage writable); false on the server */
export function useGuestAvailable(): boolean {
  return useSyncExternalStore(noSubscribe, () => GUEST_TRIAL.enabled && guestStoreOf("slot").available(), no);
}

/**
 * The session, its phase, and `start(name)` (null: started; else the reason it can't). Also the one
 * rule no page owns: a live round whose result can't be read any more ends as missed when its
 * `expiresAt` passes.
 */
export function useGuest(game: GuestGame) {
  const session = useGuestSession(game);
  const available = useGuestAvailable();
  const phase = guestPhase(session);
  const expiresAt = phase === "playing" ? session?.round?.expiresAt : undefined;
  useEffect(() => {
    if (expiresAt === undefined) return;
    const id = window.setTimeout(() => guestStoreOf(game).update((s) => expireGuestRound(s, Date.now())), Math.max(0, expiresAt - Date.now()) + 500);
    return () => window.clearTimeout(id);
  }, [game, expiresAt]);
  const start = useCallback(
    (name: string): string | null => {
      const r = guestSeats.start(game, name, Date.now());
      return r.ok ? null : r.error;
    },
    [game],
  );
  return { session, phase, available, start };
}

/**
 * The signed-in wallet as the session query knows it (null: signed out, or not known yet). A solo
 * table that went guest (its /state said 401) watches it: a sign-in in the page (the menu's sign-in)
 * takes it back to the real table without a reload.
 */
export function useSignedInAs(): string | null {
  return useSession().serverSession?.address?.toLowerCase() ?? null;
}

/**
 * A solo table's end of a try: a round whose result is known ends, unless this page is presenting it
 * (`presenting`: its reels, wheel or cards are still landing, or its result is still being held on
 * screen; the page ends it itself afterwards, endGuestTryAfter). A result found on arrival (a reload
 * mid-round) ends at once: the next try starts, or the locked card shows it.
 */
export function useGuestLock(game: GuestGame, session: GuestSession | null, presenting: boolean) {
  const settled = guestPhase(session) === "settled";
  useEffect(() => {
    if (!settled || presenting) return;
    guestStoreOf(game).update((s) => finishGuestRound(s, Date.now()));
  }, [game, settled, presenting]);
}

/**
 * End the try once this page's result has been on screen for `ms` (the presenting page's half of
 * useGuestLock). `then` gets the seat as it is after that: topped up for the next try, or locked.
 */
export function endGuestTryAfter(game: GuestGame, ms: number, then?: (s: GuestSession | null) => void): () => void {
  const id = window.setTimeout(() => {
    guestStoreOf(game).update((s) => finishGuestRound(s, Date.now()));
    then?.(guestStoreOf(game).get());
  }, Math.max(0, ms));
  return () => window.clearTimeout(id);
}
