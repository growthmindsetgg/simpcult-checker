import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ContractFunctionRevertedError, BaseError } from "viem";
import { DAO_ADDRESS, DAO_DEPLOYED } from "@/lib/config";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { publicClient } from "@/lib/server/chain";
import { ProposalView } from "./ProposalView";

export const metadata: Metadata = { title: "proposal" };

const CHAIN_TIMEOUT_MS = 2000;

/**
 * true only when the chain says so (the contract reverts NoSuchProposal past the last id). A slow or
 * failing RPC is not "missing": the page renders and the client keeps trying.
 */
async function missing(id: number): Promise<boolean> {
  if (!DAO_DEPLOYED) return true;
  const read = publicClient
    .readContract({ address: DAO_ADDRESS, abi: simpDaoAbi, functionName: "getProposal", args: [BigInt(id)] })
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
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(n) || (await missing(n))) notFound();
  return <ProposalView id={n} />;
}
