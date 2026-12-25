import { concat, encodeAbiParameters, getContractAddress, zeroHash, type Address, type Hex } from "viem";
import { CREATE2_DEPLOYER } from "@/lib/treasury/launcher";
import { SHOP_CODE } from "./shop-code";

// the browser only needs these, not the shop's code
export { PRODUCT_ID, productOf, shopAbi, type ShopProduct } from "./pay";

const creationCode = (treasury: Address): Hex => concat([SHOP_CODE, encodeAbiParameters([{ type: "address" }], [treasury])]);

/**
 * Where the shop for this treasury is. The address follows from the shop's exact code and the
 * treasury, so there is nothing to configure and nothing to trust: code at this address can only be
 * our shop, paying this treasury, whoever sent the transaction that created it.
 */
export const shopAddress = (treasury: Address): Address =>
  getContractAddress({ opcode: "CREATE2", from: CREATE2_DEPLOYER, salt: zeroHash, bytecode: creationCode(treasury) });

/** the one transaction that creates it */
export const openShopTx = (treasury: Address): { to: Address; data: Hex } => ({ to: CREATE2_DEPLOYER, data: concat([zeroHash, creationCode(treasury)]) });
