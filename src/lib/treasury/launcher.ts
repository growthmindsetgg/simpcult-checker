import {
  concat,
  decodeAbiParameters,
  encodeAbiParameters,
  encodeFunctionData,
  encodePacked,
  getContractAddress,
  isAddressEqual,
  keccak256,
  pad,
  parseAbi,
  size,
  slice,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { LAUNCHER_CODE } from "./launcher-code";
import type { Launch } from "./state";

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

/** Safe v1.4.1 on Monad (contracts/src/treasury/ISafe.sol) */
const PROXY_FACTORY = "0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67" as Address;
const SINGLETON_L2 = "0x29fcB43b46531BcA003ddC8FCB67FFE91900C762" as Address;
/** what that factory's proxyCreationCode() returns: the small contract every Safe of this version is */
const PROXY_CODE =
  "0x608060405234801561001057600080fd5b506040516101e63803806101e68339818101604052602081101561003357600080fd5b8101908080519060200190929190505050600073ffffffffffffffffffffffffffffffffffffffff168173ffffffffffffffffffffffffffffffffffffffff1614156100ca576040517f08c379a00000000000000000000000000000000000000000000000000000000081526004018080602001828103825260228152602001806101c46022913960400191505060405180910390fd5b806000806101000a81548173ffffffffffffffffffffffffffffffffffffffff021916908373ffffffffffffffffffffffffffffffffffffffff1602179055505060ab806101196000396000f3fe608060405273ffffffffffffffffffffffffffffffffffffffff600054167fa619486e0000000000000000000000000000000000000000000000000000000060003514156050578060005260206000f35b3660008037600080366000845af43d6000803e60008114156070573d6000fd5b3d6000f3fea264697066735822122003d1488ee65e08fa41e58e888a9865554c535f2c77126a82cb4c0f917f31441364736f6c63430007060033496e76616c69642073696e676c65746f6e20616464726573732070726f7669646564" as Hex;

const setupAbi = parseAbi([
  "function setup(address[] owners, uint256 threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)",
  "function installGuard(address guard)",
]);

/**
 * Everything a launch with these settings creates, worked out here instead of asked for: the launcher
 * makes its contracts in a fixed order (SimpTreasuryLauncher.sol) and the Safe's address follows from
 * its first settings. So a Monad server that lies can't slip in another treasury or agent.
 */
export function launchOf(settings: LauncherSettings): Launch {
  const launcher = launcherAddress(settings);
  const made = (nonce: bigint) => getContractAddress({ from: launcher, nonce });
  const guard = made(3n);
  const { mainWallet, secondKey, backupKey } = settings;
  const initializer = encodeFunctionData({
    abi: setupAbi,
    functionName: "setup",
    args: [
      isAddressEqual(backupKey, zeroAddress) ? [mainWallet, secondKey] : [mainWallet, secondKey, backupKey],
      2n,
      made(2n),
      encodeFunctionData({ abi: setupAbi, functionName: "installGuard", args: [guard] }),
      made(1n),
      zeroAddress,
      0n,
      zeroAddress,
    ],
  });
  const treasury = getContractAddress({
    opcode: "CREATE2",
    from: PROXY_FACTORY,
    salt: keccak256(encodePacked(["bytes32", "bytes32"], [keccak256(initializer), settings.salt])),
    bytecode: concat([PROXY_CODE, pad(SINGLETON_L2)]),
  });
  return { launcher, settings, treasury, guard, dao: made(4n), mover: made(5n) };
}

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
