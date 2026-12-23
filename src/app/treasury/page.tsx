import type { Metadata } from "next";
import { isAddress, isAddressEqual } from "viem";
import { Note } from "@/components/treasury/Bits";
import { PageHeader } from "@/components/PageHeader";
import { currentLaunch, provedLaunch } from "@/lib/server/treasury";
import { TreasuryView } from "./TreasuryView";

export const metadata: Metadata = {
  title: "Treasury",
  description: "The Simp Cult treasury: what it holds, who signs for it, and what is waiting for a signature.",
};

/** `?launcher=` shows a treasury that was created but doesn't own the NFT contract yet, for its other signers */
export default async function TreasuryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { launcher } = await searchParams;
  const asked = typeof launcher === "string" && isAddress(launcher) ? launcher : null;
  const [live, other] = await Promise.allSettled([currentLaunch(), asked ? provedLaunch(asked) : null]);
  const official = live.status === "fulfilled" ? live.value : null;
  const launch = asked ? (other.status === "fulfilled" ? other.value : null) : official;
  const failed = (asked ? other : live).status === "rejected";
  return (
    <section className="page max-w-4xl">
      <PageHeader title="Treasury" lead={launch ? "Simp Cult’s funds, NFTs and the NFT contract sit in one wallet. Nothing leaves it unless the main wallet and a second key both sign." : "One wallet for Simp Cult’s funds, NFTs and the NFT contract, where the main wallet and a second key both have to sign."} />
      {launch ? (
        <TreasuryView launch={launch} official={!!official && isAddressEqual(official.launcher, launch.launcher)} />
      ) : (
        <div className="mt-10">
          <Note tone={failed ? "bad" : "warn"}>
            {failed
              ? "Monad didn’t answer just now. Reload the page in a moment."
              : asked
                ? "This link doesn’t lead to a Simp Cult treasury. Check that you copied all of it."
                : "The treasury isn’t set up yet. The NFT contract still belongs to a normal wallet."}
          </Note>
        </div>
      )}
    </section>
  );
}
