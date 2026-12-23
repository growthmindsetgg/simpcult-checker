import Link from "next/link";

/** /dao/[id] for a proposal that doesn't exist: a real heading, lined up with the nav's left edge */
export default function ProposalNotFound() {
  return (
    <section className="page max-w-[calc(1200px+var(--gutter)*2)]">
      <p className="t-caps text-mute">Error 404</p>
      <h1 className="t-h1 mt-3 text-[clamp(36px,5vw,56px)]">Proposal not found</h1>
      <p className="mt-4 max-w-[46ch] text-[16px] leading-relaxed text-dim">
        There’s no proposal at this link. It may have a different number, or voting hasn’t opened yet.
      </p>
      <p className="mt-8 flex flex-wrap gap-3">
        <Link href="/dao" className="btn btn-primary">
          See all proposals
        </Link>
        <Link href="/" className="btn btn-ghost">
          Go to the home page
        </Link>
      </p>
    </section>
  );
}
