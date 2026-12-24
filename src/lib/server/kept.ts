export type Kept<T> = { at: number; value: T };

/** how long a visitor waits for a newer answer while there is still a good one to show */
const PATIENCE = 5000;

/**
 * One shared answer from a slow or rationed source. It is asked at most once every `fresh` ms however
 * many visitors come, by one request at a time. When it fails, the last good answer stands until it is
 * `stale` ms old, and it isn't asked again for `retry` ms. Null: no answer young enough to use.
 */
export function kept<T>(load: () => Promise<T>, { fresh, stale, retry }: { fresh: number; stale: number; retry: number }, now: () => number = Date.now) {
  let good: Kept<T> | null = null;
  let busy: Promise<void> | null = null;
  let notBefore = 0;
  return async (): Promise<Kept<T> | null> => {
    if (good && now() - good.at < fresh) return good;
    if (!busy && now() >= notBefore) {
      busy = load()
        .then((value) => void (good = { at: now(), value }))
        .catch((e) => {
          notBefore = now() + retry;
          console.warn("[kept]", String(e).slice(0, 200));
        })
        .finally(() => (busy = null));
    }
    if (busy && good) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([busy, new Promise((r) => (timer = setTimeout(r, PATIENCE)))]);
      clearTimeout(timer);
    } else await busy;
    return good && now() - good.at < stale ? good : null;
  };
}
