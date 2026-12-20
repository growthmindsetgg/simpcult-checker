"use client";
/**
 * The guest trial (./guest.ts) for React: the stored session as render state, shared by every game
 * page through the one localStorage key, and kept in step across tabs.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useSession } from "@/lib/useSession";
import { expireGuestRound, finishGuestRound, guestPhase, guestStore, startGuest, type GuestSession, type GuestStep } from "./guest";

const noSubscribe = () => () => {};
const none = () => null;
const no = () => false;

/** the guest session (null: none; always null on the server and during hydration) */
export function useGuestSession(): GuestSession | null {
  return useSyncExternalStore(guestStore.subscribe, guestStore.get, none);
}

/** this browser can keep a guest try (trial on, storage writable); false on the server */
export function useGuestAvailable(): boolean {
  return useSyncExternalStore(noSubscribe, () => guestStore.config.enabled && guestStore.available(), no);
}

/**
 * The session, its phase, and `start(name)` (null: started; else the reason it can't). Also the one
 * rule no page owns: a live round whose result can't be read any more ends as missed when its
 * `expiresAt` passes, whichever page is open.
 */
export function useGuest() {
  const session = useGuestSession();
  const available = useGuestAvailable();
  const phase = guestPhase(session);
  const expiresAt = phase === "playing" ? session?.round?.expiresAt : undefined;
  useEffect(() => {
    if (expiresAt === undefined) return;
    const id = window.setTimeout(() => guestStore.update((s) => expireGuestRound(s, Date.now())), Math.max(0, expiresAt - Date.now()) + 500);
    return () => window.clearTimeout(id);
  }, [expiresAt]);
  const start = useCallback((name: string): string | null => {
    const r: GuestStep = guestStore.update((s) => startGuest(s, name, Date.now()));
    return r.ok ? null : r.error;
  }, []);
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
 * A solo table's lock: a round whose result is known locks the try, unless this page is the one
 * presenting it (`presenting`: its reels, wheel or cards are still landing, or its result is
 * still being held on screen; that page locks it itself afterwards). A result found on arrival
 * (a reload mid-round, a round played elsewhere) locks at once: the locked card shows it.
 */
export function useGuestLock(session: GuestSession | null, presenting: boolean) {
  const settled = guestPhase(session) === "settled";
  useEffect(() => {
    if (!settled || presenting) return;
    guestStore.update((s) => finishGuestRound(s, Date.now()));
  }, [settled, presenting]);
}

/** lock the try once this page's result has been on screen for `ms` (the presenting page's half of useGuestLock) */
export function lockGuestAfter(ms: number, then?: () => void): () => void {
  const id = window.setTimeout(() => {
    guestStore.update((s) => finishGuestRound(s, Date.now()));
    then?.();
  }, Math.max(0, ms));
  return () => window.clearTimeout(id);
}
