import { decodeErrorResult, formatEther, isAddressEqual, isHex, parseAbi, parseEther, type Address, type Hex, type PublicClient } from "viem";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { clean } from "@/lib/text";
import { guardAbi, moverAbi, safeAbi } from "./abi";
import type { Call } from "./safe";

/** Monad refuses a payment that leaves less than this in a wallet, except as `mustKeep` says */
export const RESERVE = parseEther("10");
const POOR = "This wallet does not have enough MON for it.";
const BUSY = "Couldn't check this on Monad just now. Try again.";

// the polls contract (contracts/src/SimpPolls.sol) shares the DAO's errors and has these two of its own
const pollsErrors = parseAbi(["error BadOptions()", "error NoSuchOption()"]);
const ABI = [...guardAbi, ...moverAbi, ...safeAbi, ...simpDaoAbi, ...pollsErrors].filter((x) => x.type === "error");

/** contract errors in plain words */
const WHY: Record<string, string> = {
  // the agent
  OnlyTreasury: "Only the treasury itself may do this.",
  BadMainWallet: "That wallet can't become the main wallet like this. It has to be a signer and sign this transaction itself.",
  BadSignature: "One of the signatures is not from a signer of this treasury.",
  MainWalletMustSign: "The main wallet has not signed this.",
  DelegateCallNotAllowed: "The agent refuses this kind of transaction.",
  CallNotAllowed: "The agent refuses this call.",
  BadBatch: "The agent can't read this list of calls, so it refuses it.",
  NeedsTwoSignatures: "The treasury must always need exactly two signatures.",
  BothSignersMustStay: "The two wallets that sign this must both stay signers. Let another signer sign it, or add the new one first.",
  TransactionFailed: "One of the steps inside failed, so nothing was done.",
  AgentMustStay: "The agent can't be taken off like this.",
  // the NFT mover
  OnlyMainWallet: "Only the main wallet can do this.",
  TreasuryHasNoAgent: "The agent has been taken off this treasury, so nothing may be moved in.",
  TreasuryNotTestedYet: "Every key has to sign a test first.",
  NothingToMove: "No NFTs are picked.",
  MustKeepMore: "This would leave too few NFTs in the main wallet.",
  WrongNumberLeft: "The number of NFTs in the main wallet has changed. Reload the page and pick again.",
  // the DAO
  NoSuchProposal: "That proposal does not exist.",
  NotAHolder: "This wallet doesn't hold that Simp Cult NFT any more.",
  HeldTooLate: "Your NFT arrived after this vote opened, so it can't be used here.",
  TreasuryCannotVote: "The treasury itself can't take part in votes.",
  OnlyProposer: "Only the wallet that opened the proposal can do this.",
  TooSoon: "You can open one proposal a day. Try again tomorrow.",
  BadText: "The title or the text is empty or too long.",
  BadAction: "The DAO can't accept this action. Check the address and the amount.",
  VotingClosed: "Voting on this proposal is over.",
  AlreadyVoted: "This wallet has already voted.",
  VotingStarted: "Someone has voted already, so it can't be cancelled any more.",
  BadOptions: "A vote needs 2 to 100 answers, none of them empty or too long.",
  NoSuchOption: "That answer is not part of this vote.",
  NotPassed: "This proposal has not passed, was already carried out, or ran out of time.",
};

/** Safe's own numbered errors, the ones that can happen here */
const SAFE: Record<string, string> = {
  GS013: "One of the steps inside failed, so nothing was done.",
  GS020: "A signature is missing.",
  GS025: "One of the signatures is not from a signer of this treasury.",
  GS026: "One of the signatures doesn't fit. The transaction may have changed or its number may be used up. Reload the page.",
};

/** the raw answer of a reverted call, wherever viem has wrapped it */
function revertData(e: unknown): Hex | undefined {
  for (let x = e as { cause?: unknown; data?: unknown } | undefined, i = 0; x && i < 12; x = x.cause as typeof x, i++) {
    const d = typeof x.data === "object" && x.data ? (x.data as { data?: unknown }).data : x.data;
    if (isHex(d) && d.length >= 10) return d;
  }
}

/** one plain sentence for why a transaction would not work */
export function whyNot(e: unknown): string {
  const data = revertData(e);
  if (data) {
    try {
      const r = decodeErrorResult({ abi: ABI, data });
      if (WHY[r.errorName]) return WHY[r.errorName];
      if ((r.errorName as string) === "Error") return SAFE[String(r.args?.[0])] ?? `The contract says: ${clean(String(r.args?.[0])).slice(0, 160)}`;
    } catch {
      // an error of some other contract
    }
  }
  const text = String((e as { shortMessage?: string })?.shortMessage ?? (e as Error)?.message ?? "");
  const all = `${text} ${String((e as { details?: string })?.details ?? "")}`;
  const gs = Object.keys(SAFE).find((k) => all.includes(k));
  if (gs) return SAFE[gs];
  if (/insufficient (funds|balance)|exceeds.*balance|reserve balance/i.test(all)) return POOR;
  if (/revert/i.test(all)) return "The contract would refuse this.";
  return BUSY;
}

const NO_PAYMENT = "The token refuses this payment. Is the amount more than the wallet holds?";
const isPayment = (data: Hex) => data.startsWith("0xa9059cbb");
/** some tokens answer "false" instead of failing when they don't pay */
const saidNo = (data: Hex, answer: Hex | undefined) => isPayment(data) && !!answer && answer !== "0x" && BigInt(answer) !== 1n;

export type Tx = { to: Address; data: Hex; value?: bigint };
/** `later` when it isn't the contract that says no: too little MON for it, or Monad didn't answer */
export type Checked = { ok: true; gas: bigint; fee: bigint } | { ok: false; why: string; later?: boolean };

/** a wallet that runs a smart account's code (EIP-7702), or is a contract */
export const isSmart = async (client: PublicClient, wallet: Address, blockNumber?: bigint) =>
  ((await client.getCode({ address: wallet, blockNumber })) ?? "0x") !== "0x";

/**
 * Why 10 MON have to stay in this wallet; null when it may be emptied. Monad lets a plain wallet go
 * below that, if it has sent nothing and has not changed its kind of account in the last three
 * blocks (docs.monad.xyz/developer-essentials/reserve-balance).
 */
async function mustKeep(client: PublicClient, wallet: Address): Promise<string | null> {
  const before = (await client.getBlockNumber({ cacheTime: 0 })) - 4n;
  const [smart, wasSmart, sent, hadSent] = await Promise.all([
    isSmart(client, wallet),
    isSmart(client, wallet, before),
    client.getTransactionCount({ address: wallet }),
    client.getTransactionCount({ address: wallet, blockNumber: before }),
  ]);
  if (smart) return "Monad wants 10 MON to stay in a wallet with a smart account switched on.";
  return wasSmart || sent !== hadSent ? "This wallet has just sent something, and Monad wants a short break before the last 10 MON may go. Try again in a few seconds." : null;
}

/**
 * Try a transaction on the live chain without sending it. Monad charges for the gas *limit*, not for
 * what gets used, so the limit is the estimate plus a small margin instead of a wallet's guess.
 */
export async function checkTx(client: PublicClient, from: Address, tx: Tx): Promise<Checked> {
  const value = tx.value ?? 0n;
  try {
    const { data } = await client.call({ account: from, to: tx.to, data: tx.data, value });
    if (saidNo(tx.data, data)) return { ok: false, why: NO_PAYMENT };
    const [gas, price, balance] = await Promise.all([
      client.estimateGas({ account: from, to: tx.to, data: tx.data, value }),
      client.getGasPrice(),
      client.getBalance({ address: from }),
    ]);
    const limit = (gas * 115n) / 100n;
    const fee = limit * price;
    if (balance < value + fee) return { ok: false, later: true, why: `This wallet needs about ${mon(value + fee)} MON for it and has ${mon(balance)}.` };
    const left = balance - value - fee;
    const keep = value > 0n && left < RESERVE ? await mustKeep(client, from) : null;
    if (keep) return { ok: false, later: true, why: `${keep} This would leave ${mon(left)}.` };
    return { ok: true, gas: limit, fee };
  } catch (e) {
    const why = whyNot(e);
    return { ok: false, later: why === BUSY || (why === POOR && value > 0n), why };
  }
}

/** MON with at most four digits after the point */
export function mon(wei: bigint): string {
  const [whole, part = ""] = formatEther(wei).split(".");
  const short = part.slice(0, 4).replace(/0+$/, "");
  return short ? `${whole}.${short}` : whole === "0" && wei > 0n ? "0.0001" : whole;
}

/**
 * Would each call work if the treasury made it now? Null when all do. Tokens that answer "false"
 * instead of failing count as failing. Calls to the agent only make sense inside a signed
 * transaction, so those are left to the check just before sending.
 */
export async function checkCalls(client: PublicClient, t: { treasury: Address; guard: Address }, calls: Call[]): Promise<string | null> {
  const total = calls.reduce((n, c) => n + c.value, 0n);
  try {
    if (total && (await client.getBalance({ address: t.treasury })) < total) return "The treasury does not hold that much MON.";
    for (const c of calls) {
      if (isAddressEqual(c.to, t.guard)) continue;
      const { data } = await client.call({ account: t.treasury, to: c.to, data: c.data, value: c.value });
      if (saidNo(c.data, data)) return NO_PAYMENT;
    }
  } catch (e) {
    const why = whyNot(e);
    return why === "The contract would refuse this." && calls.some((c) => isPayment(c.data)) ? NO_PAYMENT : why;
  }
  return null;
}
