import type { Metadata } from "next";
import { getAddress, isAddress } from "viem";
import { PageHeader } from "@/components/PageHeader";
import { isPairCode } from "@/lib/treasury/wire";
import { KeyProof } from "./KeyProof";

export const metadata: Metadata = { title: "Join the treasury as a signer", robots: { index: false } };

export default async function KeyPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { main, code } = await searchParams;
  const ok = typeof main === "string" && isAddress(main, { strict: false }) && isPairCode(code);
  return (
    <section className="page max-w-2xl">
      <PageHeader title="Prove your new key" lead="This wallet will sign the treasury's transactions next to the main wallet." />
      {ok ? (
        <KeyProof main={getAddress(main)} code={code} />
      ) : (
        <p className="mt-10 text-dim">This link is not complete. Copy it again from the treasury setup page.</p>
      )}
    </section>
  );
}
