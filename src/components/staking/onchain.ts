import { encodeFunctionData, erc20Abi, erc721Abi, isAddressEqual, parseAbi, type Address, type Hex } from "viem";
import type { useSigner } from "@/lib/treasury/hooks";
import { FIGHTER_TOKEN_STAKE, STAKE_ASSETS, isTokenAsset, stakingContractOf, type StakeAssetId } from "@/lib/staking/config";

/**
 * What the staking page asks a wallet to sign. Permissions cover exactly what is being staked, never
 * more: one NFT, or the very amount of tokens. Taking back needs one signature and nobody's say-so.
 */
const nftAbi = parseAbi([
  "function stake(address collection, uint256[] tokenIds, uint8 game)",
  "function unstake(address collection, uint256[] tokenIds)",
  "function stakeOf(address collection, uint256 tokenId) view returns (address staker, uint64 since, uint8 game)",
]);
const tokenAbi = parseAbi(["function stake(uint256 amount)", "function unstake(uint256 amount)", "function stakedOf(address account) view returns (uint256)"]);

type Signer = ReturnType<typeof useSigner>;
export type Say = (line: string) => void;

async function send(signer: Signer, to: Address, data: Hex) {
  const account = signer.address!;
  // the node that answers may be a block behind the permission that was just given
  for (let tries = 0; ; tries++) {
    try {
      const gas = await signer.client.estimateGas({ account, to, data });
      await signer.send({ to, data }, (gas * 115n) / 100n);
      return;
    } catch (e) {
      const early = e instanceof Error && e.name === "EstimateGasExecutionError";
      if (!early || tries >= 3) throw early ? new Error("Monad would refuse this one, so it wasn’t sent. Check the number and that it’s in this wallet.") : e;
      await new Promise((r) => setTimeout(r, 1_200));
    }
  }
}

export const isTokenNumber = (text: string) => /^(0|[1-9]\d{0,77})$/.test(text);
/** "how many millions", 1 to 10 */
export const isMillions = (text: string) => /^([1-9]|10)$/.test(text);

/** who holds this NFT for the wallet now */
export async function whereIs(signer: Signer, asset: StakeAssetId, id: string): Promise<"wallet" | "staked" | "elsewhere"> {
  const { address: collection } = STAKE_ASSETS[asset];
  const contract = stakingContractOf(asset);
  const owner = await signer.client.readContract({ address: collection, abi: erc721Abi, functionName: "ownerOf", args: [BigInt(id)] }).catch(() => null);
  if (!owner) return "elsewhere";
  if (isAddressEqual(owner, signer.address!)) return "wallet";
  if (!isAddressEqual(owner, contract)) return "elsewhere";
  const [staker] = await signer.client.readContract({ address: contract, abi: nftAbi, functionName: "stakeOf", args: [collection, BigInt(id)] });
  return isAddressEqual(staker, signer.address!) ? "staked" : "elsewhere";
}

/** whole millions of a token this wallet has staked */
export async function millionsStaked(signer: Signer, asset: StakeAssetId): Promise<number> {
  const n = await signer.client.readContract({ address: stakingContractOf(asset), abi: tokenAbi, functionName: "stakedOf", args: [signer.address!] });
  return Number(n / FIGHTER_TOKEN_STAKE);
}

export async function stake(signer: Signer, asset: StakeAssetId, what: string, say: Say) {
  const { address: held, name } = STAKE_ASSETS[asset];
  const contract = stakingContractOf(asset);
  if (isTokenAsset(asset)) {
    const amount = BigInt(what) * FIGHTER_TOKEN_STAKE;
    const [has, allowed] = await Promise.all([
      signer.client.readContract({ address: held, abi: erc20Abi, functionName: "balanceOf", args: [signer.address!] }),
      signer.client.readContract({ address: held, abi: erc20Abi, functionName: "allowance", args: [signer.address!, contract] }),
    ]);
    if (has < amount) throw new Error(`This wallet has less than ${what},000,000 ${name}.`);
    if (allowed !== amount) {
      say(`1 of 2: allow exactly ${what},000,000 ${name}…`);
      await send(signer, held, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [contract, amount] }));
    }
    say("2 of 2: stake them…");
    await send(signer, contract, encodeFunctionData({ abi: tokenAbi, functionName: "stake", args: [amount] }));
    return;
  }
  const id = BigInt(what);
  const at = await whereIs(signer, asset, what);
  if (at === "staked") throw new Error("That one is staked already.");
  if (at === "elsewhere") throw new Error(`This wallet doesn’t hold ${name} #${what}.`);
  const allowed = await signer.client.readContract({ address: held, abi: erc721Abi, functionName: "getApproved", args: [id] });
  if (!isAddressEqual(allowed, contract)) {
    say(`1 of 2: allow #${what}, and only that one…`);
    await send(signer, held, encodeFunctionData({ abi: erc721Abi, functionName: "approve", args: [contract, id] }));
  }
  say("2 of 2: stake it…");
  await send(signer, contract, encodeFunctionData({ abi: nftAbi, functionName: "stake", args: [held, [id], 0] }));
}

export async function takeBack(signer: Signer, asset: StakeAssetId, what: string, say: Say) {
  const { address: held, name } = STAKE_ASSETS[asset];
  const contract = stakingContractOf(asset);
  say("Confirm in your wallet…");
  if (isTokenAsset(asset)) {
    if ((await millionsStaked(signer, asset)) < Number(what)) throw new Error(`This wallet has less than ${what},000,000 ${name} staked.`);
    await send(signer, contract, encodeFunctionData({ abi: tokenAbi, functionName: "unstake", args: [BigInt(what) * FIGHTER_TOKEN_STAKE] }));
    return;
  }
  if ((await whereIs(signer, asset, what)) !== "staked") throw new Error(`This wallet has no ${name} #${what} staked.`);
  await send(signer, contract, encodeFunctionData({ abi: nftAbi, functionName: "unstake", args: [held, [BigInt(what)]] }));
}
