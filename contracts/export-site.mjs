// Copies what the website needs out of the forge build: the DAO's ABI and the launcher's
// creation code. Run it after every contract change, from anywhere:
//   forge build --root contracts && node contracts/export-site.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const build = (name) => JSON.parse(readFileSync(here(`./out/${name}.sol/${name}.json`), "utf8"));

const dao = build("SimpDAO").abi;
writeFileSync(
  here("../src/lib/abi/simpDao.ts"),
  `// generated from contracts/src/SimpDAO.sol by contracts/export-site.mjs\nexport const simpDaoAbi = ${JSON.stringify(dao, null, 2)} as const;\n`,
);

const code = build("SimpTreasuryLauncher").bytecode;
if (Object.keys(code.linkReferences ?? {}).length) throw new Error("the launcher must not need linking");
writeFileSync(
  here("../src/lib/treasury/launcher-code.ts"),
  `// generated from contracts/src/treasury/SimpTreasuryLauncher.sol by contracts/export-site.mjs
// The creation code without its settings. A treasury's address is worked out from exactly these
// bytes, so once a treasury is live this file must not change (add a second version instead).
import type { Hex } from "viem";

export const LAUNCHER_CODE: Hex =
  "${code.object}";
`,
);
console.log(`DAO ABI: ${dao.length} entries. Launcher code: ${(code.object.length - 2) / 2} bytes.`);
