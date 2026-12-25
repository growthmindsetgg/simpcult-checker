import { formatUnits, getAddress, isAddress, isAddressEqual, parseEther, type Address, type Hex, type PublicClient } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { clean } from "@/lib/text";
import { nftAbi, tokenAbi } from "./abi";
import { sendMon, sendNft, sendToken } from "./actions";
import { checkTx, isSmart, mon, RESERVE, type Tx } from "./check";
import { listed, TOKENS, type Token } from "./tokens";

// Moving everything one wallet holds into the treasury: its Simp Cult NFTs, its tokens and, last, its
// MON. NFTs of other collections are never touched.

/** Monad's own public server; the only one of them that can list which tokens a wallet has */
const LIST = "https://rpc2.monad.xyz";
const PAGES = 10;
/**
 * Several machines answer at that address, and only some of them know the question; the others say
 * "Method not found". So it is asked several times at once, and again if none of them knew.
 */
const [AT_ONCE, ROUNDS] = [8, 8];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Listed = { tokenBalances: { contractAddress: string; tokenBalance: string | null }[]; pageKey?: string };
async function askList(params: unknown[], ask: typeof fetch, pause: (ms: number) => Promise<unknown>): Promise<Listed | undefined> {
  for (let round = 0; round < ROUNDS; round++) {
    if (round) await pause(400);
    try {
      const r = await ask(LIST, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(Array.from({ length: AT_ONCE }, (_, id) => ({ jsonrpc: "2.0", id, method: "alchemy_getTokenBalances", params }))),
        signal: AbortSignal.timeout(8_000),
      });
      const answers = (await r.json()) as { result?: Listed }[];
      const known = answers.find((a) => Array.isArray(a.result?.tokenBalances));
      if (known) return known.result;
    } catch {
      // no answer, or not one that can be read
    }
  }
}
/** what a collection of NFTs answers yes to */
const ERC721 = "0x80ac58cd";

/**
 * Every token contract Monad's server knows a balance of for this wallet. `all` is false when it didn't
 * answer or had more to say. Only a hint where to look: the balances are read from the chain itself.
 */
export async function findTokens(wallet: Address, ask: typeof fetch = fetch, pause = wait): Promise<{ found: Address[]; all: boolean }> {
  const found = new Set<Address>();
  let pageKey: string | undefined;
  for (let page = 0; page < PAGES; page++) {
    const list = await askList([wallet, "erc20", ...(pageKey ? [{ pageKey }] : [])], ask, pause);
    if (!list) break;
    for (const t of list.tokenBalances) {
      if (/[1-9a-f]/i.test((t.tokenBalance ?? "").slice(2)) && isAddress(t.contractAddress)) found.add(getAddress(t.contractAddress));
    }
    if (!list.pageKey) return { found: [...found], all: true };
    pageKey = list.pageKey;
  }
  return { found: [...found], all: false };
}

export type Holding = { token: Token; amount: bigint };

/** what a wallet holds of the tokens on Monad's list and of these others, read from the chain */
export async function readTokens(client: PublicClient, wallet: Address, others: readonly Address[]): Promise<Holding[]> {
  const more = others.filter((a) => !listed(a) && !isAddressEqual(a, NFT_ADDRESS));
  const all = [...TOKENS.map((t) => t.address), ...more];
  const amounts = await client.multicall({
    contracts: all.map((address) => ({ address, abi: tokenAbi, functionName: "balanceOf", args: [wallet] }) as const),
  });
  if (amounts.every((a) => a.status !== "success")) throw new Error("Couldn't read the balances.");
  const held = all.flatMap((address, i) => (amounts[i].result ? [{ address, amount: amounts[i].result! }] : []));
  const names = held.filter((h) => !listed(h.address));
  const said = await client.multicall({
    contracts: names.flatMap(({ address }) => [
      { address, abi: tokenAbi, functionName: "symbol" } as const,
      { address, abi: tokenAbi, functionName: "decimals" } as const,
      { address, abi: tokenAbi, functionName: "supportsInterface", args: [ERC721] } as const,
    ]),
  });
  return held.flatMap(({ address, amount }) => {
    const known = listed(address);
    if (known) return [{ token: known, amount }];
    const i = names.findIndex((n) => n.address === address);
    const [symbol, decimals, nfts] = said.slice(3 * i, 3 * i + 3);
    // an NFT collection, or nothing that works like a token
    if (nfts.result === true || decimals.status !== "success") return [];
    const name = symbol.status === "success" ? clean(String(symbol.result)).trim().slice(0, 20) : "";
    return [{ token: { address, symbol: name || "token", decimals: Number(decimals.result) }, amount }];
  });
}

export type Item = { kind: "nft"; id: number } | { kind: "token"; token: Token; amount: bigint } | { kind: "mon"; amount: bigint };
export const keyOf = (i: Item) => (i.kind === "nft" ? `nft${i.id}` : i.kind === "token" ? i.token.address : "mon");
export const nameOf = (i: Item) =>
  i.kind === "nft" ? `Simp Cult NFT #${i.id}` : i.kind === "token" ? `${formatUnits(i.amount, i.token.decimals)} ${i.token.symbol}` : `${mon(i.amount)} MON`;

/** more than a payment ever costs here: a token that asks for this much is up to something */
const MAX_FEE = parseEther("0.2");

/** all the MON that can go: what stays pays the fee even if it goes up, plus 10 MON where Monad wants that */
export async function monToMove(client: PublicClient, from: Address, treasury: Address): Promise<bigint> {
  const [balance, smart, gas, price] = await Promise.all([
    client.getBalance({ address: from }),
    isSmart(client, from),
    // Monad may not even try it for a wallet close to its limit; the treasury takes about 41,000
    client.estimateGas({ account: from, to: treasury, value: 1n }).catch(() => 50_000n),
    client.getGasPrice(),
  ]);
  const amount = balance - (smart ? RESERVE : 0n) - gas * price * 5n;
  return amount > 0n ? amount : 0n;
}

/** the transaction for one thing, for what the wallet holds of it right now; null when nothing is left */
async function txFor(client: PublicClient, from: Address, treasury: Address, item: Item): Promise<Tx | null> {
  if (item.kind === "nft") {
    const owner = await client.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "ownerOf", args: [BigInt(item.id)] });
    return isAddressEqual(owner, from) ? sendNft(NFT_ADDRESS, from, treasury, BigInt(item.id)) : null;
  }
  if (item.kind === "token") {
    const amount = await client.readContract({ address: item.token.address, abi: tokenAbi, functionName: "balanceOf", args: [from] });
    return amount > 0n ? sendToken(item.token.address, treasury, amount) : null;
  }
  const amount = await monToMove(client, from, treasury);
  return amount > 0n ? sendMon(treasury, amount) : null;
}

export type Progress = "checking" | "wallet" | "sent" | "done" | { refused: string };

export type Sweep = {
  client: PublicClient;
  from: Address;
  treasury: Address;
  /** the main wallet's own money stays with its owner, so nothing can be moved out of it this way */
  main: Address;
  items: readonly Item[];
  /** opens the wallet for one transaction and waits until it is on the chain; throws when it isn't */
  send: (tx: Tx, gas: bigint, onHash: (hash: Hex) => void) => Promise<unknown>;
  on: (key: string, p: Progress) => void;
  /** false once nobody is looking at the page any more */
  going?: () => boolean;
  pause?: (ms: number) => Promise<unknown>;
};

const TRIES = 20;

/**
 * One after the other: NFTs, tokens, and MON at the very end, because everything before it needs MON
 * for its fee. Something its contract refuses is skipped. Anything else that goes wrong (a "no" in the
 * wallet, no answer from Monad) throws and ends it, and what has moved until then has moved.
 */
export async function sweep({ client, from, treasury, main, items, send, on, going = () => true, pause = wait }: Sweep): Promise<{ refused: number; monKept: boolean }> {
  if (isAddressEqual(from, main)) throw new Error("The main wallet's own MON and tokens stay with it.");
  if (isAddressEqual(from, treasury)) throw new Error("This is the treasury itself.");
  const order = { nft: 0, token: 1, mon: 2 };
  let refused = 0;
  for (const item of [...items].sort((a, b) => order[a.kind] - order[b.kind])) {
    if (!going()) break;
    // the fees of whatever was refused still have to come from somewhere if it is tried again
    if (item.kind === "mon" && refused) return { refused, monKept: true };
    const key = keyOf(item);
    on(key, "checking");
    let tx = await txFor(client, from, treasury, item);
    let checked = tx && (await checkTx(client, from, tx));
    // the last 10 MON may only go a few blocks after whatever the wallet sent before
    for (let i = 0; item.kind === "mon" && checked && !checked.ok && checked.later && i < TRIES && going(); i++) {
      await pause(1_000);
      tx = await txFor(client, from, treasury, item);
      checked = tx && (await checkTx(client, from, tx));
    }
    if (!going()) break;
    if (!tx || !checked) {
      on(key, "done");
      continue;
    }
    if (!checked.ok && checked.later) throw new Error(`${nameOf(item)}: ${checked.why}`);
    if (!checked.ok || checked.fee > MAX_FEE) {
      refused++;
      on(key, { refused: checked.ok ? `It asks for a fee of ${mon(checked.fee)} MON, far more than normal. Better leave it.` : checked.why });
      continue;
    }
    on(key, "wallet");
    await send(tx, checked.gas, () => on(key, "sent"));
    on(key, "done");
  }
  return { refused, monKept: false };
}
