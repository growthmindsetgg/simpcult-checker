import { concat, encodeAbiParameters, getContractAddress, zeroHash, type Address, type Hex } from "viem";
import { CREATE2_DEPLOYER } from "@/lib/treasury/launcher";
import { POLLS_CODE } from "./polls-code";

const creationCode = (dao: Address): Hex => concat([POLLS_CODE, encodeAbiParameters([{ type: "address" }], [dao])]);

/**
 * Where the polls contract for this DAO is. Like the shop's, the address follows from the contract's exact
 * code and the DAO, so there is nothing to configure: code at this address can only be our contract.
 */
export const pollsAddress = (dao: Address): Address =>
  getContractAddress({ opcode: "CREATE2", from: CREATE2_DEPLOYER, salt: zeroHash, bytecode: creationCode(dao) });

/** the one transaction that puts it on Monad */
export const openPollsTx = (dao: Address): { to: Address; data: Hex } => ({ to: CREATE2_DEPLOYER, data: concat([zeroHash, creationCode(dao)]) });
