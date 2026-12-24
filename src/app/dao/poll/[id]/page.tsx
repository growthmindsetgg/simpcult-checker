import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { simpPollsAbi } from "@/lib/abi/simpPolls";
import { pollsAddress } from "@/lib/polls-contract";
import { refused } from "@/lib/server/chain-says";
import { publicClient } from "@/lib/server/chain";
import { daoForPage } from "@/lib/server/treasury";
import { PollView } from "./PollView";

export const metadata: Metadata = { title: "Poll" };

export default async function PollPage({ params }: PageProps<"/dao/poll/[id]">) {
  const { id } = await params;
  const n = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(n)) notFound();
  const dao = await daoForPage();
  const polls = dao ? pollsAddress(dao) : null;
  // a real 404 for polls that can't exist, or that the contract says don't
  if (dao === null || (polls && (await refused(publicClient.readContract({ address: polls, abi: simpPollsAbi, functionName: "getPoll", args: [BigInt(n)] }))))) notFound();
  return <PollView polls={polls} id={n} />;
}
