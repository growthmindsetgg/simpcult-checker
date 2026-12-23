import { concat, decodeAbiParameters, encodeAbiParameters, getContractAddress, isAddressEqual, size, slice, zeroHash, type Address, type Hex } from "viem";
import { LAUNCHER_CODE } from "./launcher-code";

/** the deterministic deployer that exists at this address on every chain: `salt ++ creation code` */
export const CREATE2_DEPLOYER = "0x4e59b44847b379578588920cA78FbF26c0B4956C" as Address;

export type LauncherSettings = {
  mainWallet: Address;
  secondKey: Address;
  /** the zero address for none */
  backupKey: Address;
  nft: Address;
  keep: bigint;
  salt: Hex;
};

const SETTINGS = [
  {
    type: "tuple",
    components: [
      { name: "mainWallet", type: "address" },
      { name: "secondKey", type: "address" },
      { name: "backupKey", type: "address" },
      { name: "nft", type: "address" },
      { name: "keep", type: "uint256" },
      { name: "salt", type: "bytes32" },
    ],
  },
] as const;

const creationCode = (s: LauncherSettings): Hex => concat([LAUNCHER_CODE, encodeAbiParameters(SETTINGS, [s])]);

/**
 * Where the launcher with exactly this code and these settings must be. Reading a launcher's settings
 * back and getting its own address here proves the code behind it: nobody has to be trusted.
 */
export const launcherAddress = (s: LauncherSettings): Address =>
  getContractAddress({ opcode: "CREATE2", from: CREATE2_DEPLOYER, salt: zeroHash, bytecode: creationCode(s) });

/** the one transaction that creates the treasury, the agent, the DAO and the NFT mover */
export const launchTx = (s: LauncherSettings): { to: Address; data: Hex } => ({
  to: CREATE2_DEPLOYER,
  data: concat([zeroHash, creationCode(s)]),
});

/** the settings out of a creating transaction, or null when it isn't one of ours */
export function readLaunchTx(tx: { to: Address | null; input: Hex }): LauncherSettings | null {
  if (!tx.to || !isAddressEqual(tx.to, CREATE2_DEPLOYER)) return null;
  const head = 32 + size(LAUNCHER_CODE);
  if (size(tx.input) !== head + 6 * 32) return null;
  if (slice(tx.input, 0, head).toLowerCase() !== concat([zeroHash, LAUNCHER_CODE]).toLowerCase()) return null;
  try {
    return decodeAbiParameters(SETTINGS, slice(tx.input, head))[0];
  } catch {
    return null;
  }
}
