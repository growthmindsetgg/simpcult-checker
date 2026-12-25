import type { Metadata } from "next";
import Link from "next/link";
import { Heart } from "@/components/Logo";

export const metadata: Metadata = { title: "Page not found" };

/** any address that isn’t a page. A server component: Next sends what it loads along with every page. */
export default function NotFound() {
  return (
    <section className="page max-w-[calc(1200px+var(--gutter)*2)]">
      {/* the machine's three reels: 4, a heart, 4 */}
      <p className="mb-8 flex gap-2.5" aria-hidden>
        {["4", "", "4"].map((face, i) => (
          <span
            key={i}
            className="grid aspect-[3/4] w-[clamp(72px,7vw,100px)] place-items-center rounded-[10px] bg-[linear-gradient(180deg,var(--paper-2),var(--paper-hi)_26%,var(--paper-hi)_74%,var(--paper-2))] font-[family-name:var(--callout)] text-[clamp(56px,5.6vw,80px)] leading-none font-extrabold text-[var(--paper-ink)] shadow-[inset_0_0_0_1px_var(--gold),0_14px_30px_-12px_rgb(0_0_0/0.6)]"
          >
            {face || <Heart className="w-[44%] text-[var(--neon)]" />}
          </span>
        ))}
      </p>
      <p className="t-caps text-mute">Error 404</p>
      <h1 className="t-h1 mt-3 text-[clamp(36px,5vw,56px)]">No table at this address</h1>
      <p className="mt-4 max-w-[46ch] text-[16px] leading-relaxed text-dim">
        The link is old or has a typo. The games are where they always were.
      </p>
      <p className="mt-8 flex flex-wrap gap-3">
        <Link href="/games" className="btn btn-primary">
          See the games
        </Link>
        <Link href="/" className="btn btn-ghost">
          Go to the home page
        </Link>
      </p>
    </section>
  );
}
