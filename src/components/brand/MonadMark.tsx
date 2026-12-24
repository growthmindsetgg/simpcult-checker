import { BRAND, MONAD_GLYPH_BOX, MONAD_GLYPH_PATH } from "@/lib/brand/marks";

/**
 * The Monad mark for the page chrome: Monad's logomark (the same traced path the 3D prints use,
 * src/lib/brand/marks.ts), then the word MONAD, no badge behind it. The word takes the text colour
 * (currentColor), the logomark stays Monad purple unless `glyph` says otherwise.
 */
export function MonadMark({ className, title = "Monad", glyph = BRAND.monadPurple }: { className?: string; title?: string; glyph?: string }) {
  const [x, y, w, h] = MONAD_GLYPH_BOX;
  return (
    <svg viewBox="0 0 96 24" className={className} role="img" aria-label={title}>
      <path d={MONAD_GLYPH_PATH} fill={glyph} fillRule="evenodd" transform={`scale(${24 / h}) translate(${-x} ${-y})`} />
      {/* a fixed length, so the lockup keeps its shape in whatever font the device has */}
      <text x={(24 * w) / h + 5.3} y="18.2" textLength="66" lengthAdjust="spacingAndGlyphs" fontFamily="system-ui, -apple-system, 'Segoe UI', sans-serif" fontWeight="800" fontSize="17.5" fill="currentColor">
        MONAD
      </text>
    </svg>
  );
}
