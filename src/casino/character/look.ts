/**
 * Keone's look: the tee and the face mask the visitor picks on the home hero (CharacterCustomizer).
 * One small store, three-free and React-free, so the DOM control and the 3D stage share it without
 * importing each other (the same role contract.ts plays for the slot).
 *
 * Persisted in localStorage under LOOK_KEY. The server and the first client render always use
 * DEFAULT_LOOK (plain black tee, no mask: the look the hero poster was rendered with), and the saved
 * look is read after mount, so hydration never mismatches and the poster crossfade never pops.
 *
 * Applies wherever Keone is drawn: the home hero and the slot page (both mount the casino Stage).
 *
 * Options (each slot is read on its own, so looks saved before an option was added still load as they are):
 *   tees   plain (black, the default), simp (SIMP CULT), monad (MONAD), r3tard, skrumpeys, chog, molandak
 *   masks  none (default), keone, james, eunice, bill ("Bill Monday"), wrichkid ("John W Rich Kid"):
 *          the only five people allowed in the games; and emo, an original character, not a person
 * The masks are built in code (founders/founderMasks.ts). Keone, James and Eunice are stylised
 * caricatures; Bill Monday and John W Rich Kid follow public personas. A saved mask that is no longer
 * offered (tunez) falls back to none. Partner tees are text prints (no logos), via lib/brand/marks.
 */

export const TEES = [
  { id: "plain", label: "Plain black" },
  { id: "simp", label: "SIMP CULT" },
  { id: "monad", label: "MONAD" },
  { id: "r3tard", label: "R3TARD" },
  { id: "skrumpeys", label: "SKRUMPEYS" },
  { id: "chog", label: "CHOG" },
  { id: "molandak", label: "MOLANDAK" },
] as const;

export const MASKS = [
  { id: "none", label: "No mask" },
  { id: "keone", label: "Keone" },
  { id: "james", label: "James" },
  { id: "eunice", label: "Eunice" },
  { id: "bill", label: "Bill Monday" },
  { id: "wrichkid", label: "John W Rich Kid" },
  { id: "emo", label: "Emo" },
] as const;

export type TeeId = (typeof TEES)[number]["id"];
export type MaskId = (typeof MASKS)[number]["id"];
export type KeoneLook = { readonly tee: TeeId; readonly mask: MaskId };

export const DEFAULT_LOOK: KeoneLook = Object.freeze({ tee: "plain", mask: "none" });
export const LOOK_KEY = "simp.keone.look";

const isTee = (v: unknown): v is TeeId => TEES.some((t) => t.id === v);
const isMask = (v: unknown): v is MaskId => MASKS.some((m) => m.id === v);

/** a stored value back to a look; anything unknown falls back to the default for that slot */
export function parseLook(raw: string | null | undefined): KeoneLook {
  if (!raw) return DEFAULT_LOOK;
  try {
    const o = JSON.parse(raw) as { tee?: unknown; mask?: unknown };
    const tee = isTee(o?.tee) ? o.tee : DEFAULT_LOOK.tee;
    const mask = isMask(o?.mask) ? o.mask : DEFAULT_LOOK.mask;
    return tee === DEFAULT_LOOK.tee && mask === DEFAULT_LOOK.mask ? DEFAULT_LOOK : Object.freeze({ tee, mask });
  } catch {
    return DEFAULT_LOOK;
  }
}

export const sameLook = (a: KeoneLook, b: KeoneLook) => a.tee === b.tee && a.mask === b.mask;

type Listener = () => void;
let current: KeoneLook = DEFAULT_LOOK;
let loaded = false;
const listeners = new Set<Listener>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    current = parseLook(window.localStorage.getItem(LOOK_KEY));
  } catch {
    current = DEFAULT_LOOK; // storage blocked (private mode, policy): the default look, not an error
  }
  // another tab changed it
  window.addEventListener("storage", (e) => {
    if (e.key !== LOOK_KEY) return;
    const next = parseLook(e.newValue);
    if (sameLook(next, current)) return;
    current = next;
    listeners.forEach((l) => l());
  });
}

export const keoneLook = {
  /** the current look (the default until the client has read storage) */
  get(): KeoneLook {
    load();
    return current;
  },
  set(patch: Partial<KeoneLook>) {
    load();
    const next = parseLook(JSON.stringify({ ...current, ...patch }));
    if (sameLook(next, current)) return;
    current = next;
    try {
      if (sameLook(next, DEFAULT_LOOK)) window.localStorage.removeItem(LOOK_KEY);
      else window.localStorage.setItem(LOOK_KEY, JSON.stringify(next));
    } catch {
      // not persisted, still applied for this page
    }
    listeners.forEach((l) => l());
  },
  subscribe(l: Listener) {
    load();
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  /** the server snapshot (and the first client render): always the default */
  server(): KeoneLook {
    return DEFAULT_LOOK;
  },
};
