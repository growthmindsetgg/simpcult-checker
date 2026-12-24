"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { isAddressEqual, parseEventLogs, zeroAddress, type Address } from "viem";
import { Icon } from "@/components/Icon";
import { ModalShell } from "@/components/motion";
import { toast } from "@/components/Toast";
import { ActionFields, Choice, useDraft } from "@/components/treasury/ActionFields";
import { Note } from "@/components/treasury/Bits";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { simpPollsAbi } from "@/lib/abi/simpPolls";
import { fmtDate, RULES, useDaoTreasury, useDaoTx, useMaySend, useMyProposal } from "@/lib/dao";
import { bytes, readAnswers } from "@/lib/poll-rules";
import { usePollTx } from "@/lib/polls";
import { actionCall, KIND } from "@/lib/treasury/actions";
import { checkCalls } from "@/lib/treasury/check";
import { useMonad } from "@/lib/treasury/hooks";
import { humanError } from "@/lib/useSession";
import { AnswerRows } from "./AnswerRows";

/** what anyone who holds an NFT can propose; sending something is offered to the treasury's key holders and the admin only */
const ANYONE = [KIND.decision, KIND.artwork] as const;
const KEEPERS = [KIND.decision, KIND.mon, KIND.token, KIND.nft, KIND.artwork] as const;

type Props = {
  dao: Address;
  polls: Address;
  /** is the polls contract on Monad? undefined while nobody knows */
  pollsLive: boolean | undefined;
  onClose: () => void;
};

export function NewProposal({ open, ...props }: Props & { open: boolean }) {
  const treasury = useDaoTreasury(props.dao);
  // kept out here, so closing the window by accident doesn't lose what was written
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [own, setOwn] = useState(false);
  const [rows, setRows] = useState(["", ""]);
  return (
    <ModalShell open={open} onClose={props.onClose} className="max-w-lg" label="New proposal">
      <h2 className="t-h2 text-[24px]">New proposal</h2>
      {treasury ? (
        <Form {...props} {...{ treasury, title, setTitle, text, setText, own, setOwn, rows, setRows }} />
      ) : (
        <p className="mt-6 text-mute" role="status">Reading the DAO…</p>
      )}
    </ModalShell>
  );
}

type FormProps = Props & {
  treasury: Address;
  title: string;
  setTitle: (s: string) => void;
  text: string;
  setText: (s: string) => void;
  /** a decision with its own answers instead of For or Against */
  own: boolean;
  setOwn: (b: boolean) => void;
  rows: string[];
  setRows: (r: string[]) => void;
};

function Form({ dao, polls, pollsLive, treasury, onClose, title, setTitle, text, setText, own, setOwn, rows, setRows }: FormProps) {
  const router = useRouter();
  const client = useMonad();
  const send = useDaoTx(dao);
  const sendPoll = usePollTx(polls);
  const keeper = useMaySend(treasury);
  const kinds: readonly number[] = keeper ? KEEPERS : ANYONE;
  const form = useDraft(treasury, KIND.decision);
  // another wallet was connected while a payment was being written
  if (!kinds.includes(form.draft.kind)) form.set({ kind: KIND.decision });
  const decision = form.draft.kind === KIND.decision;
  const poll = decision && own && pollsLive === true;
  const mine = useMyProposal(poll ? polls : dao);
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
    const answers = poll ? readAnswers(rows) : null;
    if (answers && "missing" in answers) return setErr(answers.missing);
    if ("missing" in form.result) return setErr(form.result.missing);
    if (!mine) return setErr("Still looking up your NFTs. Try again in a moment.");
    setErr(null);
    setStage("wallet");
    const mining = () => setStage("mining");
    const words = [BigInt(mine.token), title.trim(), text.trim()] as const;
    try {
      let page = "/dao";
      if (answers) {
        const { logs } = await sendPoll("open", [...words, answers.answers], mining);
        const made = parseEventLogs({ abi: simpPollsAbi, eventName: "PollOpened", logs }).find((l) => isAddressEqual(l.address, polls));
        if (made) page = `/dao/poll/${made.args.id}`;
      } else {
        const { logs } = await send("propose", [...words, form.result.action], mining);
        const made = parseEventLogs({ abi: simpDaoAbi, eventName: "ProposalCreated", logs }).find((l) => isAddressEqual(l.address, dao));
        if (made) page = `/dao/${made.args.id}`;
      }
      toast.ok("The vote is open", page === "/dao" ? "It will appear here shortly." : `It runs ${RULES.votingDays} days.`);
      onClose();
      setTitle("");
      setText("");
      setRows(["", ""]);
      router.push(page);
    } catch (e) {
      setErr(humanError(e));
      setStage("idle");
    }
  }

  return (
    <form className="mt-2" onSubmit={submit}>
      <p className="mb-6 text-[14px] leading-relaxed text-dim">
        Voting opens right away and runs {RULES.votingDays} days.{" "}
        {poll ? `The answer with the most votes wins, once at least ${RULES.quorum} votes are in. A tie at the top decides nothing.` : `It passes with at least ${RULES.quorum} votes and more For than Against.`}{" "}
        {poll ? "You can open one with your own answers a day." : "You can open one a day."} It costs only the network fee.
      </p>
      <div className="space-y-3">
        <input className="input" name="title" aria-label="Proposal title" autoComplete="off" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={RULES.title} />
        <textarea className="input min-h-36 resize-y" name="description" aria-label="Proposal description" placeholder="What are we deciding? Say what, why, what it costs and who carries it out." value={text} onChange={(e) => setText(e.target.value)} maxLength={RULES.description} />
        <div className={`num text-right text-[13px] ${bytes(text) > RULES.description ? "text-bad" : "text-mute"}`}>
          {bytes(text).toLocaleString("en-US")} / {RULES.description.toLocaleString("en-US")}
        </div>
      </div>
      <div className="mt-4">
        <ActionFields form={form} kinds={kinds} />
      </div>
      {decision && pollsLive && (
        <fieldset className="mt-4">
          <legend className="text-[14px] text-dim">What people can answer</legend>
          <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
            <Choice on={!own} pick={() => setOwn(false)}>For or Against</Choice>
            <Choice on={own} pick={() => setOwn(true)}>Your own answers</Choice>
          </div>
        </fieldset>
      )}
      {poll && <div className="mt-4"><AnswerRows rows={rows} setRows={(next) => { setErr(null); setRows(next); }} /></div>}
      {decision && pollsLive === false && keeper && (
        <div className="mt-4">
          <Note tone="warn">Votes with your own answers aren&apos;t switched on yet. <Link className="link" href="/dao/setup">Switch them on</Link>, it is one transaction.</Note>
        </div>
      )}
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
