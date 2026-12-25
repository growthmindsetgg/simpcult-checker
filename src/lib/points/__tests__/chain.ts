/** A pretend Monad for tests (not a test itself): who owns which Simp Cult NFT, and what the chain fails to say. */
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, parseAbi, toFunctionSelector, type Address, type Hex } from "viem";

const nft = parseAbi(["function ownerOf(uint256) view returns (address)", "function totalSupply() view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);
const SUPPLY_CALL = toFunctionSelector("totalSupply()");

export const chain = {
  /** token id → owner */
  owners: new Map<number, string>(),
  /** ids the chain gives no answer for */
  silent: new Set<number>(),
  down: false,
  /** the size of every question about owners */
  asked: [] as number[],
  reset(owner: (id: number) => string, supply = 421) {
    this.owners = new Map(Array.from({ length: supply }, (_, i) => [i + 1, owner(i + 1)]));
    this.silent.clear();
    this.down = false;
    this.asked = [];
  },
};

function call(data: Hex): Hex {
  if (data.startsWith(SUPPLY_CALL)) return encodeFunctionResult({ abi: nft, functionName: "totalSupply", result: BigInt(chain.owners.size) });
  const { args } = decodeFunctionData({ abi: multicall3Abi, data });
  const calls = args[0] as readonly { callData: Hex }[];
  chain.asked.push(calls.length);
  const result = calls.map(({ callData }) => {
    const one = decodeFunctionData({ abi: nft, data: callData });
    const id = one.functionName === "ownerOf" ? Number(one.args[0]) : -1;
    const owner = chain.silent.has(id) ? undefined : chain.owners.get(id);
    return owner
      ? { success: true, returnData: encodeFunctionResult({ abi: nft, functionName: "ownerOf", result: owner as Address }) }
      : { success: false, returnData: "0x" as Hex };
  });
  return encodeFunctionResult({ abi: multicall3Abi, functionName: "aggregate3", result });
}

const real = globalThis.fetch;
export const plugIn = () => {
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (chain.down) return new Response("no", { status: 500 });
    const one = (q: { id: number; method: string; params: { data: Hex }[] }) => ({ jsonrpc: "2.0", id: q.id, result: q.method === "eth_call" ? call(q.params[0].data) : "0x40" });
    const body = JSON.parse(String(init!.body));
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(one) : one(body)), { headers: { "content-type": "application/json" } });
  }) as typeof fetch;
};
export const plugOut = () => void (globalThis.fetch = real);
