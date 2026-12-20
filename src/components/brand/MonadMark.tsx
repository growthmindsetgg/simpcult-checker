/**
 * The Monad mark for the page chrome. A PLACEHOLDER (a purple badge with the MONAD wordmark), not
 * Monad's official logo: swap the official SVG in here (and in src/lib/brand/marks.ts for 3D) and
 * every use follows.
 */
export function MonadMark({ className, title = "Monad" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 72 24" className={className} role="img" aria-label={title}>
      <rect x="0" y="0" width="72" height="24" rx="6" fill="#836EF9" />
      <text x="36" y="16.6" textAnchor="middle" fontFamily="system-ui, -apple-system, 'Segoe UI', sans-serif" fontWeight="800" fontSize="13" fill="#fff" letterSpacing="0.5">
        MONAD
      </text>
    </svg>
  );
}
