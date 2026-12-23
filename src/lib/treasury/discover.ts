import { hexToBigInt, isAddress, isAddressEqual, pad, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { guardAbi, launcherAbi, nftAbi, safeAbi } from "./abi";
import { launcherAddress, type LauncherSettings } from "./launcher";
import { GUARD_SLOT } from "./safe";

/** everything one launch created; none of it can change afterwards */
export type Launch = {
  launcher: Address;
  settings: LauncherSettings;
  treasury: Address;
  guard: Address;
  dao: Address;
  mover: Address;
};

/** how the treasury stands right now */
export type TreasuryState = {
  owners: readonly Address[];
  threshold: number;
  /** how many transactions it has made; the next one carries this number */
  nonce: bigint;
  /** the wallet that has to sign everything, as the agent has it now */
  mainWallet: Address;
  /** false once every signer together has taken the agent off, which is final */
  agentOn: boolean;
  /** the signers that have signed a treasury transaction before, so are known to work */
  tested: readonly Address[];
  /** the treasury owns the NFT contract */
  ownsNft: boolean;
};

type Client = Pick<PublicClient, "readContract" | "multicall" | "getCode">;

/**
 * Read a launcher and prove it is ours. Its address comes from its code and settings, so when the
 * address worked out from the settings it reports is its own address, the code there is exactly the
 * audited code, and everything it reports (treasury, agent, DAO, mover) is what that code created.
 * Null when it isn't.
 */
export async function readLaunch(client: Client, launcher: Address): Promise<Launch | null> {
  const get = <F extends (typeof launcherAbi)[number]["name"]>(functionName: F) => ({ address: launcher, abi: launcherAbi, functionName }) as const;
  const code = await client.getCode({ address: launcher });
  if (!code || code === "0x") return null;
  const r = await client.multicall({
    allowFailure: true,
    contracts: [
      get("mainWallet"),
      get("secondKey"),
      get("backupKey"),
      get("nft"),
      get("keep"),
      get("salt"),
      get("treasury"),
      get("guard"),
      get("dao"),
      get("mover"),
    ],
  });
  if (r.some((x) => x.status !== "success")) return null;
  const [mainWallet, secondKey, backupKey, nft, keep, salt, treasury, guard, dao, mover] = r.map((x) => x.result) as [
    Address, Address, Address, Address, bigint, Hex, Address, Address, Address, Address,
  ];
  const settings = { mainWallet, secondKey, backupKey, nft, keep, salt };
  if (!isAddressEqual(launcherAddress(settings), launcher) || !isAddressEqual(nft, NFT_ADDRESS)) return null;
  return { launcher, settings, treasury, guard, dao, mover };
}

const addressIn = (word: Hex): Address => pad(`0x${hexToBigInt(word).toString(16)}`, { size: 20 }) as Address;

export async function readTreasury(client: Client, l: Pick<Launch, "treasury" | "guard">): Promise<TreasuryState> {
  const safe = { address: l.treasury, abi: safeAbi } as const;
  const [owners, threshold, nonce, slot, mainWallet, removed, nftOwner] = await client.multicall({
    allowFailure: false,
    contracts: [
      { ...safe, functionName: "getOwners" },
      { ...safe, functionName: "getThreshold" },
      { ...safe, functionName: "nonce" },
      { ...safe, functionName: "getStorageAt", args: [BigInt(GUARD_SLOT), 1n] },
      { address: l.guard, abi: guardAbi, functionName: "mainWallet" },
      { address: l.guard, abi: guardAbi, functionName: "removed" },
      { address: NFT_ADDRESS, abi: nftAbi, functionName: "owner" },
    ],
  });
  const signed = await client.multicall({
    allowFailure: false,
    contracts: owners.map((o) => ({ address: l.guard, abi: guardAbi, functionName: "hasSigned", args: [o] }) as const),
  });
  return {
    owners,
    threshold: Number(threshold),
    nonce,
    mainWallet,
    agentOn: isAddressEqual(addressIn(slot), l.guard) && !removed,
    tested: owners.filter((_, i) => signed[i]),
    ownsNft: isAddressEqual(nftOwner, l.treasury),
  };
}

/** the launch behind whoever owns the NFT contract now, or null while that is still a normal wallet */
export async function findLaunch(client: Client): Promise<Launch | null> {
  const owner = await client.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "owner" });
  const code = await client.getCode({ address: owner });
  // a wallet with a delegation (EIP-7702) has 23 bytes of "code" and is still a wallet
  if (!code || code === "0x" || code.startsWith("0xef0100")) return null;
  let launcher: Address;
  try {
    const slot = await client.readContract({ address: owner, abi: safeAbi, functionName: "getStorageAt", args: [BigInt(GUARD_SLOT), 1n] });
    const guard = addressIn(slot);
    if (isAddressEqual(guard, zeroAddress)) return null;
    launcher = await client.readContract({ address: guard, abi: guardAbi, functionName: "launcher" });
  } catch (e) {
    // "not one of ours" and "the chain didn't answer" must not look the same
    if ((e as Error)?.name === "ContractFunctionExecutionError" && /revert|returned no data/i.test((e as Error).message)) return null;
    throw e;
  }
  const launch = await readLaunch(client, launcher);
  return launch && isAddressEqual(launch.treasury, owner) ? launch : null;
}

export const isLauncherParam = (s: string | null | undefined): s is Address => !!s && isAddress(s, { strict: false });
