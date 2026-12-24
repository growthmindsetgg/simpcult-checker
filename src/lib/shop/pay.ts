import { decodeFunctionData, encodeFunctionData, isAddressEqual, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";

/** contracts/src/shop/SimpShop.sol */
export const shopAbi = parseAbi([
  "function treasury() view returns (address)",
  "function buy(bytes32 product, bytes32 ref) payable",
  "event Bought(address indexed buyer, bytes32 indexed product, bytes32 indexed ref, uint256 amount)",
]);

export type ShopProduct = "spoints" | "billboard";
export const PRODUCT_ID: Record<ShopProduct, Hex> = { spoints: keccak256(toHex("spoints")), billboard: keccak256(toHex("billboard")) };
export const productOf = (id: Hex): ShopProduct | null => (Object.keys(PRODUCT_ID) as ShopProduct[]).find((p) => PRODUCT_ID[p] === id) ?? null;

/**
 * The last look before the wallet opens: is this payment to the shop the page named, for the product
 * that was picked, and nothing else? The same words are written out again and compared, so nothing can
 * hide behind them.
 */
export function payIsFor(tx: { to: Address; data: Hex }, want: { shop: Address; product: ShopProduct }): boolean {
  try {
    if (!isAddressEqual(tx.to, want.shop)) return false;
    const call = decodeFunctionData({ abi: shopAbi, data: tx.data });
    return call.functionName === "buy" && call.args[0] === PRODUCT_ID[want.product] && encodeFunctionData({ abi: shopAbi, functionName: "buy", args: call.args }) === tx.data.toLowerCase();
  } catch {
    return false;
  }
}
