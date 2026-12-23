import {
  decodeFunctionData,
  encodeFunctionData,
  formatEther,
  formatUnits,
  getAddress,
  isAddress,
  isAddressEqual,
  parseAbi,
  parseUnits,
  size,
  slice,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { simpDaoAbi } from "@/lib/abi/simpDao";
import { guardAbi, multiSendAbi, nftAbi, safeAbi, tokenAbi } from "./abi";
import { MULTISEND_CALL_ONLY, type Call, type SafeTx } from "./safe";
import { NFT_ADDRESS } from "@/lib/config";
import { clean } from "@/lib/text";
import { listed, type Token } from "./tokens";

// ---------------------------------------------------------------- making calls

export const sendMon = (to: Address, amount: bigint): Call => ({ to, value: amount, data: "0x" });

export const sendToken = (token: Address, to: Address, amount: bigint): Call => ({
  to: token,
  value: 0n,
  data: encodeFunctionData({ abi: tokenAbi, functionName: "transfer", args: [to, amount] }),
});

export const sendNft = (collection: Address, from: Address, to: Address, id: bigint): Call => ({
  to: collection,
  value: 0n,
  data: encodeFunctionData({ abi: nftAbi, functionName: "safeTransferFrom", args: [from, to, id] }),
});

export const setArtwork = (nft: Address, uri: string): Call => ({
  to: nft,
  value: 0n,
  data: encodeFunctionData({ abi: nftAbi, functionName: "setBaseURI", args: [uri] }),
});

/** moves nothing: proves that both keys work before anything is entrusted to them */
export const testCall = (treasury: Address): Call => ({ to: treasury, value: 0n, data: "0x" });
export const isTest = (tx: Pick<SafeTx, "to" | "value" | "data" | "operation">, treasury: Address) =>
  tx.operation === 0 && isAddressEqual(tx.to, treasury) && tx.value === 0n && tx.data === "0x";

/** the kinds of proposals the DAO knows (`Kind` in contracts/src/SimpDAO.sol, same numbers) */
export const KIND = { decision: 0, mon: 1, token: 2, nft: 3, artwork: 4 } as const;
export type Kind = (typeof KIND)[keyof typeof KIND];

/** what a proposal does when it passes; unused fields are zero or empty */
export type DaoAction = { kind: number; target: Address; to: Address; amount: bigint; uri: string };

export const NO_ACTION: DaoAction = { kind: KIND.decision, target: zeroAddress, to: zeroAddress, amount: 0n, uri: "" };

/** the call behind an action, the same one SimpDAO.actionCall builds; null when there is nothing to send */
export function actionCall(a: DaoAction, treasury: Address): Call | null {
  switch (a.kind) {
    case KIND.mon:
      return sendMon(a.to, a.amount);
    case KIND.token:
      return sendToken(a.target, a.to, a.amount);
    case KIND.nft:
      return sendNft(a.target, treasury, a.to, a.amount);
    case KIND.artwork:
      return setArtwork(NFT_ADDRESS, a.uri);
  }
  return null;
}

/** a passed vote: first marked as done in the DAO, so it can never be paid out twice, then done */
export const carryOut = (dao: Address, id: bigint, action: Call | null): Call[] => [
  { to: dao, value: 0n, data: encodeFunctionData({ abi: simpDaoAbi, functionName: "markExecuted", args: [id] }) },
  ...(action ? [action] : []),
];

/** the start of a Safe's linked list of signers */
const HEAD = "0x0000000000000000000000000000000000000001" as Address;

export type Signers = { treasury: Address; guard: Address; mainWallet: Address; owners: readonly Address[] };

const isSigner = (t: Signers, who: Address) => t.owners.some((o) => isAddressEqual(o, who));

/** the signer before this one in the Safe's list, which it wants to be told */
function before(t: Signers, signer: Address): Address {
  const at = t.owners.findIndex((o) => isAddressEqual(o, signer));
  if (at < 0) throw new Error("that wallet is not a signer");
  return at ? t.owners[at - 1] : HEAD;
}

const onSafe = (t: Signers, data: Hex): Call => ({ to: t.treasury, value: 0n, data });

/** one more signer; still two signatures on everything */
export function addSigner(t: Signers, signer: Address): Call[] {
  if (isSigner(t, signer)) throw new Error("that wallet is already a signer");
  return [onSafe(t, encodeFunctionData({ abi: safeAbi, functionName: "addOwnerWithThreshold", args: [signer, 2n] }))];
}

/**
 * The two wallets that sign a transaction both stay signers in it: the agent insists, because they are
 * the only keys sure to work. So the signer that leaves can't be the one that signs next to the main
 * wallet, and with just two signers the new one has to be added before the old one can go.
 */
export function replaceSigner(t: Signers, oldSigner: Address, newSigner: Address): Call[] {
  if (isAddressEqual(oldSigner, t.mainWallet)) throw new Error("the main wallet is changed another way");
  if (isSigner(t, newSigner)) throw new Error("that wallet is already a signer");
  if (t.owners.length < 3) throw new Error("add the new wallet first, then take the old one off");
  return [onSafe(t, encodeFunctionData({ abi: safeAbi, functionName: "swapOwner", args: [before(t, oldSigner), oldSigner, newSigner] }))];
}

/** take a signer off; the main wallet and one more always stay */
export function removeSigner(t: Signers, signer: Address): Call[] {
  if (isAddressEqual(signer, t.mainWallet)) throw new Error("the main wallet is changed another way");
  if (t.owners.length < 3) throw new Error("the treasury needs two signers");
  return [onSafe(t, encodeFunctionData({ abi: safeAbi, functionName: "removeOwner", args: [before(t, signer), signer, 2n] }))];
}

/**
 * Make another signer the main wallet. The agent accepts it only when that signer signs this very
 * transaction next to the main wallet of today, so the place can't go to a key that doesn't work.
 * The old main wallet stays a normal signer until it is taken off with removeSigner.
 */
export function changeMainWallet(t: Signers, next: Address): Call[] {
  if (!isSigner(t, next) || isAddressEqual(next, t.mainWallet)) throw new Error("make that wallet a signer first");
  return [{ to: t.guard, value: 0n, data: encodeFunctionData({ abi: guardAbi, functionName: "setMainWallet", args: [next] }) }];
}

/** the signers that can sign this next to the main wallet; empty when the agent would refuse it from anyone */
export function coSigners(tx: Pick<SafeTx, "to" | "value" | "data" | "operation">, t: Signers): Address[] {
  let able = t.owners.filter((o) => !isAddressEqual(o, t.mainWallet));
  const without = (who: Address) => (isAddressEqual(who, t.mainWallet) ? [] : able.filter((o) => !isAddressEqual(o, who)));
  for (const c of (tx.operation ? splitBatch(tx.data) : [tx]) ?? []) {
    try {
      if (isAddressEqual(c.to, t.guard)) {
        const f = decodeFunctionData({ abi: guardAbi, data: c.data });
        if (f.functionName === "setMainWallet") able = able.filter((o) => isAddressEqual(o, f.args[0]));
      } else if (isAddressEqual(c.to, t.treasury)) {
        const f = decodeFunctionData({ abi: safeAbi, data: c.data });
        if (f.functionName === "swapOwner" || f.functionName === "removeOwner") able = without(f.args[1]);
      }
    } catch {
      // not a call this page makes; describe() warns about it
    }
  }
  return able;
}

// ---------------------------------------------------------------- reading what people type

/** "12.5" with a token's decimals, or null when it isn't a plain positive number that fits */
export function parseAmount(text: string, decimals: number): bigint | null {
  const t = text.trim();
  if (!/^\d{1,30}(\.\d+)?$/.test(t)) return null;
  if ((t.split(".")[1] ?? "").length > decimals) return null;
  const n = parseUnits(t, decimals);
  return n > 0n ? n : null;
}

/** a full address; mixed-case ones must have a right checksum, which catches a mistyped letter */
export function parseAddress(text: string): Address | null {
  const t = text.trim();
  if (!isAddress(t) || isAddressEqual(t, zeroAddress)) return null;
  return getAddress(t);
}

/** where every NFT's details are read from: the token number is glued on the end, so it ends in "/" */
export function parseArtwork(text: string): string | null {
  const t = text.trim();
  // plain characters only: letters that look like others would lead somewhere else
  return /^(ipfs|https):\/\/[^\s"'<>\\]+\/$/.test(t) && /^[!-~]{1,200}$/.test(t) ? t : null;
}

// ---------------------------------------------------------------- saying what a transaction does

export type Tone = "plain" | "warn" | "danger";
export type Line = { tone: Tone; text: string };

export type Context = {
  treasury: Address;
  guard?: Address;
  dao?: Address;
  nft: Address;
  mainWallet?: Address;
  /** tokens the page has looked up itself, besides the ones on Monad's list */
  tokens?: Token[];
};

const KNOWN = parseAbi([
  "function transfer(address to, uint256 amount)",
  "function transferFrom(address from, address to, uint256 id)",
  "function safeTransferFrom(address from, address to, uint256 id)",
  "function safeTransferFrom(address from, address to, uint256 id, bytes data)",
  "function approve(address spender, uint256 amount)",
  "function increaseAllowance(address spender, uint256 amount)",
  "function setApprovalForAll(address operator, bool approved)",
  "function setBaseURI(string uri)",
  "function lockURI(string password)",
  "function transferOwnership(address newOwner)",
  "function renounceOwnership()",
  "function setDefaultRoyalty(address receiver, uint16 bps)",
  "function markExecuted(uint256 id)",
  "function setMainWallet(address newMainWallet)",
  "function swapOwner(address prevOwner, address oldOwner, address newOwner)",
  "function addOwnerWithThreshold(address owner, uint256 threshold)",
  "function removeOwner(address prevOwner, address owner, uint256 threshold)",
  "function changeThreshold(uint256 threshold)",
  "function setGuard(address guard)",
  "function enableModule(address module)",
  "function setFallbackHandler(address handler)",
]);

const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** the calls inside a batch, or null when the bytes are not a well-formed list of plain calls */
export function splitBatch(data: Hex): Call[] | null {
  let packed: Hex;
  try {
    packed = decodeFunctionData({ abi: multiSendAbi, data }).args[0];
    // no spare bytes hidden behind the list
    if (encodeFunctionData({ abi: multiSendAbi, functionName: "multiSend", args: [packed] }) !== data.toLowerCase()) return null;
  } catch {
    return null;
  }
  const calls: Call[] = [];
  const end = size(packed);
  let at = 0;
  while (at < end) {
    if (at + 85 > end || slice(packed, at, at + 1) !== "0x00") return null;
    const to = getAddress(slice(packed, at + 1, at + 21));
    const value = BigInt(slice(packed, at + 21, at + 53));
    const len = BigInt(slice(packed, at + 53, at + 85));
    if (len > BigInt(end - at - 85)) return null;
    const stop = at + 85 + Number(len);
    calls.push({ to, value, data: len ? slice(packed, at + 85, stop) : "0x" });
    at = stop;
  }
  return calls.length ? calls : null;
}

/**
 * What a treasury transaction will do, read from the bytes that get signed and from nothing else:
 * whatever title somebody gave it, this is what a signer goes by. Anything not recognised is a danger.
 */
export function describe(tx: Pick<SafeTx, "to" | "value" | "data" | "operation">, c: Context): Line[] {
  if (tx.operation === 0) return [describeCall(tx, c)];
  const calls = same(tx.to, MULTISEND_CALL_ONLY) && tx.value === 0n ? splitBatch(tx.data) : null;
  if (!calls) return [{ tone: "danger", text: "Runs code this page cannot read, as the treasury itself. Do not sign." }];
  return calls.map((x) => describeCall(x, c));
}

function describeCall(call: Call, c: Context): Line {
  const plain = (text: string): Line => ({ tone: "plain", text });
  const warn = (text: string): Line => ({ tone: "warn", text });
  const danger = (text: string): Line => ({ tone: "danger", text });

  if (call.data === "0x") {
    if (call.value === 0n) {
      return same(call.to, c.treasury) ? plain("A test. It moves nothing.") : danger(`An empty call to ${call.to}. It should not be needed.`);
    }
    const mon = `${formatEther(call.value)} MON`;
    return same(call.to, c.treasury) ? warn(`Sends ${mon} from the treasury to itself.`) : plain(`Send ${mon} to ${call.to}.`);
  }

  const unknown = danger(`Calls ${call.to} in a way this page cannot read. Do not sign unless you know exactly what it is.`);
  if (call.value !== 0n) return unknown;
  let f: ReturnType<typeof decodeFunctionData<typeof KNOWN>>;
  try {
    f = decodeFunctionData({ abi: KNOWN, data: call.data });
    // the same call written with odd padding or extra bytes is not one this site made
    if (encodeFunctionData({ abi: KNOWN, functionName: f.functionName, args: f.args } as never).toLowerCase() !== call.data.toLowerCase()) return unknown;
  } catch {
    return unknown;
  }

  const known = listed(call.to);
  const token = known ?? c.tokens?.find((t) => same(t.address, call.to));
  const isNft = same(call.to, c.nft);
  switch (f.functionName) {
    case "transfer":
      if (isNft || same(call.to, c.treasury)) return unknown;
      if (!token) return warn(`Send ${f.args[1]} of the smallest units of an unlisted token (${call.to}) to ${f.args[0]}.`);
      return known
        ? plain(`Send ${formatUnits(f.args[1], token.decimals)} ${token.symbol} to ${f.args[0]}. Token contract: ${token.address}.`)
        : warn(`Send ${formatUnits(f.args[1], token.decimals)} “${clean(token.symbol)}” to ${f.args[0]}. This token is not on this site's list and the name is its own claim, so check its contract: ${token.address}.`);
    case "transferFrom":
    case "safeTransferFrom":
      if (!same(f.args[0], c.treasury)) return unknown;
      if (f.functionName === "safeTransferFrom" && f.args.length === 3) {
        return isNft
          ? plain(`Send Simp Cult NFT #${f.args[2]} to ${f.args[1]}.`)
          : warn(`Send NFT #${f.args[2]} of the collection ${call.to} to ${f.args[1]}.`);
      }
      return unknown;
    case "setBaseURI":
      if (!isNft) return unknown;
      return parseArtwork(f.args[0]) === f.args[0]
        ? warn(`Change the picture and details of every Simp Cult NFT. They will be read from ${f.args[0]}`)
        : danger(`Breaks the picture and details of every Simp Cult NFT: this is not a usable address for them: ${clean(f.args[0]).slice(0, 300) || "(empty)"}`);
    case "lockURI":
      return danger("Freezes the NFT pictures and details FOREVER. They can never be changed again.");
    case "transferOwnership":
      return danger(`Gives the ownership of ${isNft ? "the Simp Cult NFT contract" : call.to} away to ${f.args[0]}.`);
    case "renounceOwnership":
      return danger(`Throws away the ownership of ${isNft ? "the Simp Cult NFT contract" : call.to} forever.`);
    case "setDefaultRoyalty":
      return isNft ? warn(`Send the collection's royalties (${f.args[1] / 100}% of each sale) to ${f.args[0]}.`) : unknown;
    case "approve":
    case "increaseAllowance":
      return danger(`Lets ${f.args[0]} take tokens (${token?.symbol ?? call.to}) out of the treasury later, with no signature.`);
    case "setApprovalForAll":
      return f.args[1]
        ? danger(`Lets ${f.args[0]} take EVERY NFT of ${isNft ? "Simp Cult" : call.to} out of the treasury, with no signature.`)
        : plain(`Stops ${f.args[0]} from moving the treasury's NFTs of ${isNft ? "Simp Cult" : call.to}.`);
    case "markExecuted":
      return same(call.to, c.dao) ? plain(`Mark vote #${f.args[0]} as carried out.`) : unknown;
    case "setMainWallet":
      return same(call.to, c.guard) ? danger(`Makes ${f.args[0]} the main wallet, which has to sign everything.`) : unknown;
  }
  // the rest changes the treasury itself
  if (!same(call.to, c.treasury)) return unknown;
  switch (f.functionName) {
    case "swapOwner":
      return danger(`Replaces the signer ${f.args[1]} with ${f.args[2]}.`);
    case "addOwnerWithThreshold":
      return danger(`Adds the signer ${f.args[0]}. From then on ${f.args[1]} signatures are needed.`);
    case "removeOwner":
      return danger(`Removes the signer ${f.args[1]}. From then on ${f.args[2]} signatures are needed.`);
    case "changeThreshold":
      return danger(`Changes how many signatures are needed to ${f.args[0]}.`);
    case "setGuard":
      return danger("Takes the two-signature agent OFF the treasury or swaps it for another one. Do not sign unless that is the plan.");
    case "enableModule":
      return danger(`Lets ${f.args[0]} move everything with no signature. The agent will refuse this.`);
    case "setFallbackHandler":
      return danger("Changes how the treasury answers other contracts. The agent will refuse this.");
  }
  return unknown;
}

type Bytes = Pick<SafeTx, "to" | "value" | "data" | "operation">;

/** the votes a transaction marks as carried out, and everything else it does */
export function marks(tx: Bytes, dao: Address | undefined): { ids: bigint[]; rest: Call[] } {
  const ids: bigint[] = [];
  const rest: Call[] = [];
  for (const x of (tx.operation ? splitBatch(tx.data) : [tx]) ?? []) {
    try {
      if (!same(x.to, dao)) throw 0;
      const f = decodeFunctionData({ abi: simpDaoAbi, data: x.data });
      if (f.functionName !== "markExecuted") throw 0;
      ids.push(f.args[0]);
    } catch {
      rest.push({ to: x.to, value: x.value, data: x.data });
    }
  }
  return { ids, rest };
}

/**
 * Does a transaction that marks votes as carried out do what those votes decided, all of it and nothing
 * more? `decided` holds what the chain says each marked vote decided, in the order marks() gives them.
 */
export function compareVotes(tx: Bytes, c: Context, decided: (DaoAction | null)[]): Line[] {
  const { ids, rest } = marks(tx, c.dao);
  const danger = (text: string): Line => ({ tone: "danger", text });
  if (!ids.length) return [];
  const unread = ids.filter((_, i) => !decided[i]);
  if (unread.length) return [danger(`Couldn't read what vote #${unread.join(", #")} decided, so nobody can say if this fits it. Reload the page before you sign.`)];

  const left = [...rest];
  const lines: Line[] = [];
  ids.forEach((id, i) => {
    const must = actionCall(decided[i]!, c.treasury);
    if (!must) return;
    const at = left.findIndex((x) => same(x.to, must.to) && x.value === must.value && same(x.data, must.data));
    if (at < 0) lines.push(danger(`Leaves out what vote #${id} decided: ${describeCall(must, c).text}`));
    else left.splice(at, 1);
  });
  for (const x of left) lines.push(danger(`No vote named here decided this: ${describeCall(x, c).text}`));
  if (lines.length) return lines;
  const votes = ids.length === 1 ? `vote #${ids[0]}` : `votes #${ids.join(", #")}`;
  return [{ tone: "plain", text: rest.length ? `The rest is exactly what ${votes} decided.` : `Nothing has to be sent for ${votes}.` }];
}

/** the strongest warning in a list */
export const worst = (lines: Line[]): Tone =>
  lines.some((l) => l.tone === "danger") ? "danger" : lines.some((l) => l.tone === "warn") ? "warn" : "plain";
