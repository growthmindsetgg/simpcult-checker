import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { isAddress, isAddressEqual } from "viem";
import { Note } from "@/components/treasury/Bits";
import { PageHeader } from "@/components/PageHeader";
import { currentLaunch, provedLaunch } from "@/lib/server/treasury";
import { TreasuryView, TreasuryWaiting } from "./TreasuryView";

export const metadata: Metadata = {
  title: "Treasury",
  description: "The Simp Cult treasury: what it holds, who signs for it, and what is waiting for a signature.",
};

const LEAD = "Simp Cult’s funds, NFTs and the NFT contract sit in one wallet. Nothing leaves it unless the main wallet and a second key both sign.";

/** `?launcher=` shows a treasury that was created but doesn't own the NFT contract yet, for its other signers */
async function find(launcher: string | string[] | undefined) {
  const asked = typeof launcher === "string" && isAddress(launcher) ? launcher : null;
  const [live, other] = await Promise.allSettled([currentLaunch(), asked ? provedLaunch(asked) : null]);
  const current = live.status === "fulfilled" ? live.value : null;
  // without the official one to compare with, nobody could tell whose treasury a link shows
  if (asked && live.status === "rejected") return { asked, launch: null, official: false, failed: true };
  const launch = asked ? (other.status === "fulfilled" ? other.value : null) : current;
  return { asked, launch, official: !!launch && !!current && isAddressEqual(current.launcher, launch.launcher), failed: (asked ? other : live).status === "rejected" };
}
type Found = ReturnType<typeof find>;

// the placeholders are here and not in a loading.tsx, which would also stand for /treasury/nfts, /setup and /key below this page
export default async function TreasuryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const found = find((await searchParams).launcher);
  return (
    <section className="page max-w-5xl">
      <PageHeader title={<Suspense fallback="Treasury"><Title found={found} /></Suspense>} lead={<Suspense fallback={LEAD}><Lead found={found} /></Suspense>} aside={<Link href="/dao" className="btn btn-ghost">See the votes</Link>} />
      <Suspense fallback={<TreasuryWaiting />}><Treasury found={found} /></Suspense>
    </section>
  );
}

/** a link can show anybody's treasury on this page, so the headline says when it isn't ours */
async function Title({ found }: { found: Found }) {
  const { launch, official } = await found;
  return launch && !official ? "Not the Simp Cult treasury" : "Treasury";
}

async function Lead({ found }: { found: Found }) {
  const { launch, official } = await found;
  if (launch && !official) return "This link shows a treasury that somebody else set up, or one that isn’t in use yet. It holds nothing of Simp Cult’s.";
  return launch ? LEAD : "One wallet for Simp Cult’s funds, NFTs and the NFT contract, where the main wallet and a second key both have to sign.";
}

async function Treasury({ found }: { found: Found }) {
  const { asked, launch, official, failed } = await found;
  if (launch) return <TreasuryView launch={launch} official={official} />;
  return (
    <div className="mt-10">
      <Note tone={failed ? "bad" : "warn"}>
        {failed
          ? "Monad didn’t answer just now. Reload the page in a moment."
          : asked
            ? "This link doesn’t lead to a Simp Cult treasury. Check that you copied all of it."
            : "The treasury isn’t set up yet. The NFT contract still belongs to a normal wallet."}
      </Note>
    </div>
  );
}
