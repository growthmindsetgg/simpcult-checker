import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { publicClient } from "@/lib/server/chain";
import { refused } from "@/lib/server/chain-says";
import { daoForPage } from "@/lib/server/treasury";
import { ProposalView } from "./ProposalView";

export const metadata: Metadata = { title: "Proposal" };

export default async function ProposalPage({ params }: PageProps<"/dao/[id]">) {
  const { id } = await params;
  const n = Number(id);
  // a real 404 (status and page) for ids that can't exist or that the DAO says don't
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(n)) notFound();
  const dao = await daoForPage();
  if (dao === null || (dao && (await refused(publicClient.readContract({ address: dao, abi: simpDaoAbi, functionName: "getProposal", args: [BigInt(n)] }))))) notFound();
  return <ProposalView dao={dao ?? null} id={n} />;
}
