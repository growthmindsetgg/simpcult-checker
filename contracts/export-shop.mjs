// Copies the shop's creation code out of the forge build for the website. Run it from anywhere:
//   forge build --root contracts && node contracts/export-shop.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const code = JSON.parse(readFileSync(here("./out/SimpShop.sol/SimpShop.json"), "utf8")).bytecode;
if (Object.keys(code.linkReferences ?? {}).length) throw new Error("the shop must not need linking");
writeFileSync(
  here("../src/lib/shop/shop-code.ts"),
  `// generated from contracts/src/shop/SimpShop.sol by contracts/export-shop.mjs
// The creation code without its setting (the treasury). The shop's address is worked out from exactly
// these bytes, so once a shop is live this file must not change (add a second version instead).
import type { Hex } from "viem";

export const SHOP_CODE: Hex =
  "${code.object}";
`,
);
console.log(`Shop code: ${(code.object.length - 2) / 2} bytes.`);
