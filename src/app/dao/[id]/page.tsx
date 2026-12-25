import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { tabTitle } from "@/components/dao/words";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { publicClient } from "@/lib/server/chain";
import { asked } from "@/lib/server/chain-says";
import { daoForPage } from "@/lib/server/treasury";
import { ProposalView } from "./ProposalView";

/** the proposal as Monad has it now, asked once for the title and the page together */
const read = cache(async (id: string) => {
  const n = Number(id);
  // a real 404 (status and page) for ids that can't exist or that the DAO says don't
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(n)) notFound();
  const dao = await daoForPage();
  if (dao === null) notFound();
  if (!dao) return { dao: null, n };
  const { no, said } = await asked(publicClient.readContract({ address: dao, abi: simpDaoAbi, functionName: "getProposal", args: [BigInt(n)] }));
  if (no) notFound();
  return { dao, n, said };
});

export async function generateMetadata({ params }: PageProps<"/dao/[id]">): Promise<Metadata> {
  const { n, said } = await read((await params).id);
  return { title: (said && tabTitle(said.raw[0].title)) ?? `Proposal #${n}`, description: "A vote of the Simp DAO, decided by the people who hold a Simp Cult NFT." };
}

export default async function ProposalPage({ params }: PageProps<"/dao/[id]">) {
  const { dao, n, said } = await read((await params).id);
  return <ProposalView dao={dao} id={n} first={said} />;
}
