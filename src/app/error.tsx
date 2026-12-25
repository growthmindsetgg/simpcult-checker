"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

/** a page that broke while it loaded or was in use: the bar, the menu and the footer stay */
export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // what had the focus went with the page
  useEffect(() => heading.current?.focus(), []);

  // a part of the site that is gone since the last update: only a fresh page finds the new ones
  const again = () => ((error as Error | null)?.name === "ChunkLoadError" ? window.location.reload() : retry());

  return (
    <section className="page max-w-[calc(1200px+var(--gutter)*2)]">
      <p className="t-caps text-mute">Something broke</p>
      <h1 id="page-error" ref={heading} tabIndex={-1} className="t-h1 mt-3 text-[clamp(36px,5vw,56px)] outline-none">
        The house needs a second
      </h1>
      <p className="mt-4 max-w-[46ch] text-[16px] leading-relaxed text-dim">
        This page didn’t load. Your points are safe: they live on our side, not in this tab.
      </p>
      <p className="mt-8 flex flex-wrap gap-3">
        <button type="button" className="btn btn-primary" onClick={again}>
          Try again
        </button>
        <Link href="/" className="btn btn-ghost">
          Go to the home page
        </Link>
      </p>
    </section>
  );
}
