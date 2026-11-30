/** dev-only render counter for the perf runs (window.__roulette.renders); a no-op in production */
export function devCount(name: string) {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return;
  const w = window as unknown as { __roulette?: { renders?: Record<string, number> } };
  const r = ((w.__roulette ??= {}).renders ??= {});
  r[name] = (r[name] ?? 0) + 1;
}
