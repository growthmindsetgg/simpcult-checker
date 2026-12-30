/**
 * A table's sounds never stop its game: whatever a browser's audio does (a context it closed, a
 * node it refuses), the call just stays silent. Changes `voices` in place.
 */
export function quiet(voices: object): void {
  const all = voices as Record<string, (...a: unknown[]) => unknown>;
  for (const [name, play] of Object.entries(all)) {
    all[name] = (...a) => {
      try {
        return play.apply(all, a);
      } catch (e) {
        console.warn(`[sound] ${name} failed`, e);
      }
    };
  }
}
