// Copies what the website needs for polls out of the forge build. Run it from anywhere:
//   forge build --root contracts && node contracts/export-polls.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const { abi, bytecode } = JSON.parse(readFileSync(here("./out/SimpPolls.sol/SimpPolls.json"), "utf8"));
if (Object.keys(bytecode.linkReferences ?? {}).length) throw new Error("the polls contract must not need linking");
writeFileSync(
  here("../src/lib/abi/simpPolls.ts"),
  `// generated from contracts/src/SimpPolls.sol by contracts/export-polls.mjs\nexport const simpPollsAbi = ${JSON.stringify(abi, null, 2)} as const;\n`,
);
writeFileSync(
  here("../src/lib/polls-code.ts"),
  `// generated from contracts/src/SimpPolls.sol by contracts/export-polls.mjs
// The creation code without its setting (the DAO). The polls contract's address is worked out from
// exactly these bytes, so once it is live this file must not change (add a second version instead).
import type { Hex } from "viem";

export const POLLS_CODE: Hex =
  "${bytecode.object}";
`,
);
console.log(`Polls ABI: ${abi.length} entries. Creation code: ${(bytecode.object.length - 2) / 2} bytes.`);
