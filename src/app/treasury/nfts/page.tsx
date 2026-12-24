import type { Metadata } from "next";
import Link from "next/link";
import { Note } from "@/components/treasury/Bits";
import { PageHeader } from "@/components/PageHeader";
import { currentLaunch } from "@/lib/server/treasury";
import { NftUpdate } from "./NftUpdate";

export const metadata: Metadata = {
  title: "NFT update",
  description: "Where the treasury’s signers change the names, pictures and owners of the Simp Cult NFTs, with a record of every change.",
};

export default async function NftUpdatePage() {
  const launch = await currentLaunch().catch(() => undefined);
  return (
    <section className="page max-w-4xl">
      <PageHeader
        title="NFT update"
        lead="New pictures for all 421, and NFTs to their new owners, in one treasury transaction. The main wallet and a second key both sign it."
        aside={<Link href="/treasury" className="link tap text-[14.5px]">Back to the treasury</Link>}
      />
      {launch ? (
        <NftUpdate launch={launch} />
      ) : (
        <div className="mt-10">
          <Note tone={launch === undefined ? "bad" : "warn"}>{launch === undefined ? "Monad didn’t answer just now. Reload the page in a moment." : "The treasury isn’t set up yet."}</Note>
        </div>
      )}
    </section>
  );
}
