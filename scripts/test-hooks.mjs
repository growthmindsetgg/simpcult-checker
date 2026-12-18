// Lets `node --test` run the TypeScript sources directly (Node 24 strips the types): extensionless
// relative imports ("./config") find their .ts files the way the Next bundler does, "@/x" maps to
// src/x, and the Next-only "server-only" guard is a no-op. Used by `npm test`.
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const src = pathToFileURL(join(process.cwd(), "src") + "/").href;

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (spec.startsWith("@/")) spec = new URL(spec.slice(2), src).href;
    let r;
    try {
      r = next(spec, ctx);
    } catch (e) {
      if ((spec.startsWith(".") || spec.startsWith("file:")) && !/\.[cm]?[jt]sx?$/.test(spec)) {
        try {
          r = next(`${spec}.ts`, ctx);
        } catch {
          r = next(`${spec}/index.ts`, ctx);
        }
      } else throw e;
    }
    if (r.url.endsWith(".ts")) r = { ...r, format: "module-typescript" };
    return r;
  },
});
