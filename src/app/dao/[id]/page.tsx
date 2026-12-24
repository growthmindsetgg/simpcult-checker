import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContractFunctionRevertedError, BaseError, type Address } from "viem";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { publicClient } from "@/lib/server/chain";
import { daoForPage } from "@/lib/server/treasury";
import { ProposalView } from "./ProposalView";

export const metadata: Metadata = { title: "Proposal" };

const CHAIN_TIMEOUT_MS = 2000;

/**
 * true only when the chain says so (the contract reverts NoSuchProposal past the last id). A slow or
 * failing RPC is not "missing": the page renders and the client keeps trying.
 */
async function missing(dao: Address, id: number): Promise<boolean> {
  const read = publicClient
    .readContract({ address: dao, abi: simpDaoAbi, functionName: "getProposal", args: [BigInt(id)] })
    .then(
      () => false,
      (e) => e instanceof BaseError && !!e.walk((x) => x instanceof ContractFunctionRevertedError),
    );
  // never hold the page on a slow RPC: past this the client view takes over
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), CHAIN_TIMEOUT_MS);
  });
  const out = await Promise.race([read, late]);
  clearTimeout(timer);
  return out;
}

export default async function ProposalPage({ params }: PageProps<"/dao/[id]">) {
  const { id } = await params;
  const n = Number(id);
  // a real 404 (status and page) for ids that can't exist or that the DAO says don't
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(n)) notFound();
  const dao = await daoForPage();
  if (dao === null || (dao && (await missing(dao, n)))) notFound();
  return <ProposalView dao={dao ?? null} id={n} />;
}
