import { concat, encodeAbiParameters, getContractAddress, zeroHash, type Address, type Hex } from "viem";
import { CREATE2_DEPLOYER } from "./launcher";
import { MOVER_CODE } from "./mover-code";
import type { Launch } from "./state";

/**
 * The mover that came with the treasury can never leave fewer than 50 NFTs in the main wallet. This is
 * the same contract again with a smaller number, for when most of those 50 go to the treasury too.
 */
export const FEW = 5n;

const code = ({ settings: s, treasury, guard }: Launch): Hex =>
  concat([
    MOVER_CODE,
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "address" }, { type: "address" }, { type: "uint256" }],
      [s.nft, treasury, guard, s.mainWallet, FEW],
    ),
  ]);

/** follows from the contract's code and settings, so whatever is at this address is exactly that mover */
export const fewMover = (l: Launch): Address =>
  getContractAddress({ opcode: "CREATE2", from: CREATE2_DEPLOYER, salt: zeroHash, bytecode: code(l) });

/** the one transaction that creates it */
export const fewMoverTx = (l: Launch): { to: Address; data: Hex } => ({ to: CREATE2_DEPLOYER, data: concat([zeroHash, code(l)]) });
