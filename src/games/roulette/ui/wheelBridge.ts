/**
 * The stage ↔ game bridge for roulette (no three.js here, so the DOM game can import it freely).
 * The 3D wheel registers a driver when it mounts and flips `ready` after its first drawn frames;
 * the game calls whichever driver is live (3D, or the flat SVG wheel).
 */
export interface WheelDriver {
  /** the croupier pushes the wheel: called the moment the spin request leaves */
  push(): void;
  /** launch the ball and land it in `pocket`; resolves once it rests there */
  land(pocket: number, opts: { short: boolean }): Promise<void>;
  /** put the ball in a pocket without a spin (null: the ball waits off the wheel) */
  rest(pocket: number | null): void;
  /** light the winning pocket; null clears */
  highlight(pocket: number | null, won: boolean): void;
  /** framing: betting (the wheel smaller, the board on top) or the spin (the wheel takes the stage) */
  focus(mode: "bet" | "spin"): void;
}

type Listener = () => void;
let driver: WheelDriver | null = null;
let ready = false;
const listeners = new Set<Listener>();
const emit = () => listeners.forEach((l) => l());

export const wheel = {
  register(d: WheelDriver | null) {
    driver = d;
    if (!d) ready = false;
    emit();
  },
  get driver() {
    return driver;
  },
  setReady(v: boolean) {
    ready = v;
    emit();
  },
  get ready() {
    return ready;
  },
  subscribe(l: Listener) {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
};
