"use client";

import { useEffect, useState } from "react";
import { bytesToHex, type Address, type Hex } from "viem";

/** what this browser remembers between visits; nothing secret, and everything else is read from the chain */
export type Saved = {
  /** names the place where the new keys leave their proofs */
  code: string;
  second?: Address;
  backup?: Address;
  salt?: Hex;
  launcher?: Address;
  fundsDone?: boolean;
  /** most of the 50 go to the treasury as well */
  few?: boolean;
};

/** how many NFTs stay in the main wallet, for KOLs later. The mover contract holds to it too. */
export const RESERVED = 50n;

const KEY = "simp:treasury:setup:v1";
export const random = (bytes: number): Hex => bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)));
const fresh = (): Saved => ({ code: random(16).slice(2) });

/** null when there is nothing, or nothing readable */
function read(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null;
    return s && typeof s.code === "string" && /^[0-9a-f]{32}$/.test(s.code) ? s : null;
  } catch {
    return null;
  }
}

function load(): Saved {
  const kept = read();
  if (kept) return kept;
  const s = fresh();
  store(s);
  return s;
}

/** false when the browser won't keep it (private window, full storage) */
export function store(s: Saved): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
    return true;
  } catch {
    return false;
  }
}

/** only for parts that render after mounting */
export function useSaved() {
  const [saved, set] = useState(load);
  // the same page in another tab may have got further
  useEffect(() => {
    const changed = (e: StorageEvent) => {
      const now = e.key === KEY || e.key === null ? read() : null;
      if (now) set(now);
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  return {
    saved,
    /** keeps it before returning, so a transaction never goes out with its settings lost */
    save(change: Partial<Saved>): boolean {
      const next = { ...(read() ?? saved), ...change };
      set(next);
      return store(next);
    },
    reset() {
      const next = fresh();
      set(next);
      store(next);
    },
  };
}
