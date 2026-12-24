import { concat, encodeAbiParameters, getContractAddress, keccak256, parseAbi, toHex, zeroHash, type Address, type Hex } from "viem";
import { CREATE2_DEPLOYER } from "@/lib/treasury/launcher";
import { SHOP_CODE } from "./shop-code";

/** contracts/src/shop/SimpShop.sol */
export const shopAbi = parseAbi([
  "function treasury() view returns (address)",
  "function buy(bytes32 product, bytes32 ref) payable",
  "event Bought(address indexed buyer, bytes32 indexed product, bytes32 indexed ref, uint256 amount)",
]);

export type ShopProduct = "spoints" | "billboard";
export const PRODUCT_ID: Record<ShopProduct, Hex> = { spoints: keccak256(toHex("spoints")), billboard: keccak256(toHex("billboard")) };
export const productOf = (id: Hex): ShopProduct | null => (Object.keys(PRODUCT_ID) as ShopProduct[]).find((p) => PRODUCT_ID[p] === id) ?? null;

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
