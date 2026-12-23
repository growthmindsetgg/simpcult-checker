import { isAddress, isAddressEqual, zeroAddress, type Address, type Hex } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { guardAbi, launcherAbi, nftAbi, safeAbi } from "./abi";
import { launchOf } from "./launcher";
import { GUARD_SLOT } from "./safe";
import { addressIn, type Client, type Launch } from "./state";

export { readTreasury, type Launch, type TreasuryState } from "./state";

/**
 * Read a launcher and prove it is ours. Its address comes from its code and settings, so when the
 * address worked out from the settings it reports is its own address, the code there is exactly the
 * audited code. What that code created (treasury, agent, DAO, mover) is worked out here too, not
 * taken from the answer. Null when it isn't ours.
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
    ],
  });
  const failed = r.find((x) => x.status !== "success");
  if (failed) {
    if (notOurs(failed.error)) return null;
    throw failed.error;
  }
  const [mainWallet, secondKey, backupKey, nft, keep, salt] = r.map((x) => x.result) as [Address, Address, Address, Address, bigint, Hex];
  const launch = launchOf({ mainWallet, secondKey, backupKey, nft, keep, salt });
  return isAddressEqual(launch.launcher, launcher) && isAddressEqual(nft, NFT_ADDRESS) ? launch : null;
}

/** "not one of ours" and "the chain didn't answer" must not look the same */
const notOurs = (e: unknown) => /revert|returned no data/i.test(String((e as Error)?.message));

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
    if (notOurs(e)) return null;
    throw e;
  }
  const launch = await readLaunch(client, launcher);
  return launch && isAddressEqual(launch.treasury, owner) ? launch : null;
}

export const isLauncherParam = (s: string | null | undefined): s is Address => !!s && isAddress(s, { strict: false });
