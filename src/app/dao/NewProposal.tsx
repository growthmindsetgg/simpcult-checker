"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAccount, useWriteContract, usePublicClient } from "wagmi";
import { decodeEventLog } from "viem";
import { dao, useDaoConfig } from "@/lib/dao";
import { DAO_ADDRESS, short } from "@/lib/config";
import { Icon } from "@/components/Icon";
import { ModalShell } from "@/components/motion";
import { toast } from "@/components/Toast";

export function NewProposal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [stage, setStage] = useState<"idle" | "wallet" | "mining">("idle");
  const { writeContractAsync } = useWriteContract();
  const { isConnected } = useAccount();
  const client = usePublicClient();
  const cfg = useDaoConfig();
  const router = useRouter();

  async function submit() {
    setErr(null);
    if (!isConnected) return setErr("Connect your wallet to send the proposal.");
    if (!title.trim() || title.length > 120) return setErr("Give the proposal a title of up to 120 characters.");
    if (desc.length > 4000) return setErr("Keep the description to 4,000 characters or fewer.");
    try {
      setStage("wallet");
      const hash = await writeContractAsync({ ...dao, functionName: "propose", args: [title.trim(), desc.trim()] });
      setStage("mining");
      toast.info("Proposal sent", "Waiting for confirmation on Monad.");
      const rc = await client!.waitForTransactionReceipt({ hash });
      let id: number | null = null;
      for (const log of rc.logs) {
        try {
          const ev = decodeEventLog({ abi: dao.abi, data: log.data, topics: log.topics });
          if (ev.eventName === "ProposalCreated") id = Number(ev.args.id);
        } catch { /* not ours */ }
      }
      toast.ok("Proposal published", id !== null ? `Proposal #${id} is on Monad.` : "It will appear here shortly.");
      onClose();
      router.push(id !== null ? `/dao/${id}` : "/dao");
    } catch (e) {
      const msg = (e as Error).message.split("\n")[0];
      setErr(msg);
      toast.bad("Proposal not sent", msg);
      setStage("idle");
    }
  }

  return (
    <ModalShell open={open} onClose={onClose} className="max-w-lg">
        <h2 className="t-h2 text-[24px]">New proposal</h2>
        <p className="mt-2 text-[14px] leading-relaxed text-dim">
          This sends one transaction to <span className="mono">{short(DAO_ADDRESS)}</span> (propose). Voting opens{" "}
          {cfg.data?.delay ? `after ${Math.round(cfg.data.delay / 60)} min` : "immediately"} and runs{" "}
          {cfg.data ? `${Math.round(cfg.data.period / 3600)}h` : "…"}.
        </p>
        <div className="mt-6 space-y-3">
          <input className="input" name="title" aria-label="Proposal title" autoComplete="off" placeholder="Title (up to 120 characters)" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
          <textarea className="input min-h-36 resize-y" name="description" aria-label="Proposal description" placeholder="What are we deciding? Say what, why, what it costs and who carries it out." value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={4000} />
          <div className="text-right text-[13px] text-mute">{desc.length.toLocaleString("en-US")} / 4,000</div>
        </div>
        {err && <p className="mt-2 text-xs text-bad">{err}</p>}
        <div className="mt-5 flex gap-2.5">
          <button className="btn btn-primary flex-1" onClick={submit} disabled={stage !== "idle" || !isConnected}>
            {stage === "idle" ? "Submit proposal" : stage === "wallet" ? <><Icon name="spinner" /> Confirm in wallet</> : <><Icon name="spinner" /> Confirming</>}
          </button>
          <button className="btn btn-ghost" onClick={onClose} disabled={stage === "mining"}>Cancel</button>
        </div>
    </ModalShell>
  );
}
