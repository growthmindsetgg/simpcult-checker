import { decodeFunctionData, encodeFunctionData, isAddressEqual, keccak256, parseAbi, toHex, type Address, type Hex } from "viem";

/** contracts/src/shop/SimpShop.sol */
export const shopAbi = parseAbi([
  "function treasury() view returns (address)",
  "function buy(bytes32 product, bytes32 ref) payable",
  "event Bought(address indexed buyer, bytes32 indexed product, bytes32 indexed ref, uint256 amount)",
]);

export type ShopProduct = "spoints" | "billboard" | "spins";
export const PRODUCT_ID: Record<ShopProduct, Hex> = { spoints: keccak256(toHex("spoints")), billboard: keccak256(toHex("billboard")), spins: keccak256(toHex("spins")) };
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

/** a price in wei, with the sPoints and the Points it buys */
export type Deal = { price: bigint; total: number; points: number };
/** The same look at the amounts: no dearer than the page showed, and no less of either. A better price doesn't make up for fewer Points. */
export const asGoodAs = (quote: Deal, shown: Deal): boolean => quote.price <= shown.price && quote.total >= shown.total && quote.points >= shown.points;
