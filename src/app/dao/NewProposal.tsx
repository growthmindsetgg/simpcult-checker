"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { isAddressEqual, parseEventLogs, zeroAddress, type Address } from "viem";
import { Icon } from "@/components/Icon";
import { ModalShell } from "@/components/motion";
import { toast } from "@/components/Toast";
import { ActionFields, useDraft } from "@/components/treasury/ActionFields";
import { Note } from "@/components/treasury/Bits";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { fmtDate, RULES, useDaoTreasury, useDaoTx, useMyProposal } from "@/lib/dao";
import { actionCall, KIND } from "@/lib/treasury/actions";
import { checkCalls } from "@/lib/treasury/check";
import { useMonad } from "@/lib/treasury/hooks";
import { humanError } from "@/lib/useSession";

const KINDS = [KIND.decision, KIND.mon, KIND.token, KIND.nft, KIND.artwork] as const;

/** the contract counts bytes, so an emoji takes up more room than a letter */
const bytes = (s: string) => new TextEncoder().encode(s.trim()).length;

export function NewProposal({ dao, open, onClose }: { dao: Address; open: boolean; onClose: () => void }) {
  const treasury = useDaoTreasury(dao);
  // kept out here, so closing the window by accident doesn't lose what was written
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  return (
    <ModalShell open={open} onClose={onClose} className="max-w-lg" label="New proposal">
      <h2 className="t-h2 text-[24px]">New proposal</h2>
      <p className="mt-2 text-[14px] leading-relaxed text-dim">
        Voting opens right away and runs {RULES.votingDays} days. It passes with at least {RULES.quorum} votes and more For than Against. You can open one
        proposal a day.
      </p>
      {treasury ? <Form {...{ dao, treasury, onClose, title, setTitle, text, setText }} /> : <p className="mt-6 text-mute" role="status">Reading the DAO…</p>}
    </ModalShell>
  );
}

type FormProps = {
  dao: Address;
  treasury: Address;
  onClose: () => void;
  title: string;
  setTitle: (s: string) => void;
  text: string;
  setText: (s: string) => void;
};

function Form({ dao, treasury, onClose, title, setTitle, text, setText }: FormProps) {
  const router = useRouter();
  const client = useMonad();
  const send = useDaoTx(dao);
  const mine = useMyProposal(dao);
  const form = useDraft(treasury, KIND.decision);
  const [err, setErr] = useState<string | null>(null);
  const [stage, setStage] = useState<"idle" | "wallet" | "mining">("idle");
  // kept from the first render of the form, which is when it opened
  const [opened] = useState(() => Date.now() / 1000);

  const action = "action" in form.result ? form.result.action : null;
  const call = action && actionCall(action, treasury);
  const { data: unable } = useQuery({
    queryKey: ["dao", dao, "able", call?.to, call?.data, String(call?.value)],
    enabled: !!call,
    queryFn: () => checkCalls(client, { treasury, guard: zeroAddress }, [call!]),
  });
  const tooSoon = !!mine && mine.from > opened;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || bytes(title) > RULES.title) return setErr(title.trim() ? "The title is too long." : "Give the proposal a title.");
    if (bytes(text) > RULES.description) return setErr("The description is too long.");
    if ("missing" in form.result) return setErr(form.result.missing);
    if (!mine) return setErr("Still looking up your NFTs. Try again in a moment.");
    setErr(null);
    setStage("wallet");
    try {
      const receipt = await send("propose", [BigInt(mine.token), title.trim(), text.trim(), form.result.action], () => setStage("mining"));
      const made = parseEventLogs({ abi: simpDaoAbi, eventName: "ProposalCreated", logs: receipt.logs }).find((l) => isAddressEqual(l.address, dao));
      toast.ok("Proposal published", made ? `Proposal #${made.args.id} is on Monad.` : "It will appear here shortly.");
      onClose();
      router.push(made ? `/dao/${made.args.id}` : "/dao");
    } catch (e) {
      setErr(humanError(e));
      setStage("idle");
    }
  }

  return (
    <form className="mt-6" onSubmit={submit}>
      <div className="space-y-3">
        <input className="input" name="title" aria-label="Proposal title" autoComplete="off" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={RULES.title} />
        <textarea className="input min-h-36 resize-y" name="description" aria-label="Proposal description" placeholder="What are we deciding? Say what, why, what it costs and who carries it out." value={text} onChange={(e) => setText(e.target.value)} maxLength={RULES.description} />
        <div className={`num text-right text-[13px] ${bytes(text) > RULES.description ? "text-bad" : "text-mute"}`}>
          {bytes(text).toLocaleString("en-US")} / {RULES.description.toLocaleString("en-US")}
        </div>
      </div>
      <div className="mt-4">
        <ActionFields form={form} kinds={KINDS} />
      </div>
      {action && action.kind !== KIND.decision && (
        <p className="mt-4 text-[13px] leading-relaxed text-mute">
          If it passes, nothing moves by itself: the main wallet and a second treasury key still have to sign it, within {RULES.carryOutDays} days.
        </p>
      )}
      {unable && <div className="mt-4"><Note tone="warn">The treasury couldn&apos;t do this right now. {unable} You can still open the vote.</Note></div>}
      {tooSoon && <div className="mt-4"><Note tone="warn">You can open your next proposal on {fmtDate(mine.from)}.</Note></div>}
      {err && <p className="mt-4 text-[14px] text-bad" role="alert">{err}</p>}
      <div className="mt-5 flex gap-2.5">
        <button className="btn btn-primary flex-1" disabled={stage !== "idle" || tooSoon}>
          {stage === "idle" ? "Open the vote" : <><Icon name="spinner" /> {stage === "wallet" ? "Confirm in wallet" : "Confirming"}</>}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={stage === "mining"}>Cancel</button>
      </div>
    </form>
  );
}
