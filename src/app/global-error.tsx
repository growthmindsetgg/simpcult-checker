"use client";

/**
 * The layout itself broke: this replaces the whole document, so it brings its own <html> and its own
 * styles (the site's css is not loaded here) and uses nothing that could break a second time.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const again = () => ((error as Error | null)?.name === "ChunkLoadError" ? window.location.reload() : retry());
  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#2c0e6b", color: "#fff", colorScheme: "dark", fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' }}>
        <title>The house needs a second · Simp Machine</title>
        <main style={{ display: "grid", minHeight: "100dvh", boxSizing: "border-box", placeContent: "center", justifyItems: "start", padding: 24 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon.svg" alt="Simp Machine" width={72} height={72} />
          <h1 style={{ margin: "24px 0 0", fontSize: "clamp(30px, 8vw, 48px)", lineHeight: 1.08, fontWeight: 800 }}>The house needs a second</h1>
          <p style={{ margin: "16px 0 0", maxWidth: "46ch", fontSize: 16, lineHeight: 1.6, color: "#d9ccff" }}>
            This page didn’t load. Your points are safe: they live on our side, not in this tab.
          </p>
          <button
            type="button"
            onClick={again}
            style={{ marginTop: 32, minHeight: 48, padding: "0 22px", border: 0, borderRadius: 10, background: "#ff3fae", color: "#2b0a22", font: "inherit", fontSize: 16, fontWeight: 700, cursor: "pointer" }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
