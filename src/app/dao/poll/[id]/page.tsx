import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { tabTitle } from "@/components/dao/words";
import { simpPollsAbi } from "@/lib/abi/simpPolls";
import { pollsAddress } from "@/lib/polls-contract";
import { asked } from "@/lib/server/chain-says";
import { publicClient } from "@/lib/server/chain";
import { daoForPage } from "@/lib/server/treasury";
import { PollView } from "./PollView";

/** the poll as Monad has it now, asked once for the title and the page together */
const read = cache(async (id: string) => {
  const n = Number(id);
  // a real 404 for polls that can't exist, or that the contract says don't
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(n)) notFound();
  const dao = await daoForPage();
  if (dao === null) notFound();
  const polls = dao ? pollsAddress(dao) : null;
  if (!polls) return { polls: null, n };
  const { no, said } = await asked(publicClient.readContract({ address: polls, abi: simpPollsAbi, functionName: "getPoll", args: [BigInt(n)] }));
  if (no) notFound();
  return { polls, n, said };
});

export async function generateMetadata({ params }: PageProps<"/dao/poll/[id]">): Promise<Metadata> {
  const { n, said } = await read((await params).id);
  return { title: (said && tabTitle(said.raw.title)) ?? `Poll #${n}`, description: "A vote of the Simp DAO, decided by the people who hold a Simp Cult NFT." };
}

export default async function PollPage({ params }: PageProps<"/dao/poll/[id]">) {
  const { polls, n, said } = await read((await params).id);
  return <PollView polls={polls} id={n} first={said} />;
}
