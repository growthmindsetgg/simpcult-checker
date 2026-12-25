// Lets `node --test` run the TypeScript sources directly (Node 24 strips the types): extensionless
// relative imports ("./config") find their .ts files the way the Next bundler does, "@/x" maps to
// src/x, and the Next-only "server-only" guard is a no-op. Used by `npm test`.
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

// Tests never touch a real database: with no KV credentials every store falls back to its
// in-memory twin (src/lib/server/store.ts, src/lib/points/store.ts), and NODE_ENV is never
// "production" (production refuses the in-memory stores). Child processes the tests spawn inherit
// this environment.
for (const k of Object.keys(process.env)) {
  if (/^(POINTS_DB_|SIMPDB_KV_|UPSTASH_REDIS_|KV_REST_API_|KV_URL$|REDIS_URL$)/.test(k)) delete process.env[k];
}
if (process.env.NODE_ENV === "production" || !process.env.NODE_ENV) process.env.NODE_ENV = "test";

const src = pathToFileURL(join(process.cwd(), "src") + "/").href;

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "server-only") return { url: "data:text/javascript,export {}", shortCircuit: true };
    if (spec.startsWith("@/")) spec = new URL(spec.slice(2), src).href;
    // the next package has no exports map, so plain Node needs the file: "next/server" → next/server.js
    if (/^next\/[a-z-]+$/.test(spec)) spec += ".js";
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
