import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { pollsAddress } from "@/lib/polls-contract";
import { daoForPage } from "@/lib/server/treasury";
import { OpenPolls } from "./OpenPolls";

export const metadata: Metadata = { title: "Votes with your own answers", robots: { index: false } };
export const dynamic = "force-dynamic";

/** One transaction, once: it puts the contract for votes with their own answers on Monad. */
export default async function DaoSetupPage() {
  const dao = await daoForPage();
  return (
    <section className="page max-w-5xl">
      <PageHeader
        title="Votes with your own answers"
        lead="The DAO’s own votes are For or Against. This adds votes where the holder who opens one writes the answers, up to 100 of them. Same voters, same 3 days, same 11 votes needed."
      />
      <div className="max-w-3xl"><OpenPolls dao={dao} polls={dao ? pollsAddress(dao) : undefined} /></div>
    </section>
  );
}
