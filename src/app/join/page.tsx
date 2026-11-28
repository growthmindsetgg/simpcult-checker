import type { Metadata } from "next";
import { Suspense } from "react";
import { JoinFlow } from "./JoinFlow";
import { PageHeader } from "@/components/PageHeader";

export const metadata: Metadata = {
  title: "Join",
  description: "Sign in with your Monad wallet to start earning SIMP Points. Sign a free message, or send a 0 MON check to yourself.",
};

export default function JoinPage() {
  return (
    <section className="page max-w-3xl">
      <PageHeader
        eyebrow="Sign in to start earning"
        title="Join the cult"
        lead={
          <>
            Prove a wallet is yours to start earning SIMP Points. Sign a free message, or send a 0 MON check to
            yourself from any wallet app. Telegram is optional and gets you 3× points.
          </>
        }
      />
      {/* the flow reads ?via= from the URL, so it renders on the client */}
      <Suspense fallback={<div className="mt-12 h-64" aria-hidden />}>
        <JoinFlow />
      </Suspense>
    </section>
  );
}
