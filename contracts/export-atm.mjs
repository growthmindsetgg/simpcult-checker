// Copies the ATM's rehearsal code out of the forge build for the website. Run it from anywhere:
//   forge build --root contracts && node contracts/export-atm.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const code = JSON.parse(readFileSync(here("./out/SwapRehearsal.sol/SwapRehearsal.json"), "utf8")).deployedBytecode;
if (Object.keys(code.linkReferences ?? {}).length || Object.keys(code.immutableReferences ?? {}).length) throw new Error("the rehearsal must stand on its own");
writeFileSync(
  here("../src/lib/atm/rehearsal-code.ts"),
  `// generated from contracts/src/atm/SwapRehearsal.sol by contracts/export-atm.mjs
// The running code itself, not creation code: it is never deployed, only lent to a node for one read-only call.
import type { Hex } from "viem";

export const REHEARSAL_CODE: Hex =
  "${code.object}";
`,
);
console.log(`Rehearsal code: ${(code.object.length - 2) / 2} bytes.`);
