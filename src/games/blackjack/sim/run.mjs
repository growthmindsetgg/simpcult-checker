// Runs the TypeScript RTP sim with plain Node 24 (built-in type stripping), no
// extra dependencies. The resolve hook lets extensionless relative imports
// ("./config") find their .ts files, the way the Next bundler does.
//
//   node src/games/blackjack/sim/run.mjs                  # RTP report
//   node src/games/blackjack/sim/run.mjs 2000000 200000  # custom hand counts
//   SIM_ENTRY=test.ts node src/games/blackjack/sim/run.mjs   # rules + fairness tests
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

registerHooks({
  resolve(spec, ctx, next) {
    let r;
    try {
      r = next(spec, ctx);
    } catch (e) {
      if (spec.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(spec)) r = next(`${spec}.ts`, ctx);
      else throw e;
    }
    if (r.url.endsWith(".ts")) r = { ...r, format: "module-typescript" };
    return r;
  },
});

const here = dirname(fileURLToPath(import.meta.url));
await import(pathToFileURL(join(here, process.env.SIM_ENTRY ?? "rtp.ts")).href);
