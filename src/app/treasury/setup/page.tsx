import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { currentLaunch } from "@/lib/server/treasury";
import type { Launch } from "@/lib/treasury/state";
import { Setup } from "./Setup";

export const metadata: Metadata = { title: "Set up the treasury", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  // when the chain can't be read here, the page in the browser finds out by itself
  const live: Launch | null = await currentLaunch().catch(() => null);
  return (
    <section className="page max-w-3xl">
      <PageHeader
        title="Set up the treasury"
        lead="Create a wallet that two keys have to sign for, then hand it the NFT contract, the funds and the NFTs. Every step is tried on the live chain and shown to you before your wallet opens."
      />
      <Setup live={live} />
    </section>
  );
}
