import { DurableObject } from "cloudflare:workers";
import { Engine } from "./engine.mjs";

/**
 * The points database behind the same REST calls as Upstash:
 *   POST /             ["GET", "key"]           → {"result": …}
 *   POST /pipeline     [["GET", "a"], [ … ]]    → [{"result": …}, …]
 *   POST /multi-exec   the same, all or nothing
 * with `Authorization: Bearer <DB_TOKEN>`. See README.md.
 */

const same = async (a, b) => {
  const d = (s) => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = await Promise.all([d(a), d(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
};
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** Cloudflare's own daily limits, told the way the site already understands (isStorageLimit) */
const refusal = (e) =>
  /exceeded|free tier|quota|limit/i.test(e?.message ?? "") && !/^ERR /.test(e?.message ?? "")
    ? "ERR max requests limit exceeded. Cloudflare's daily free limit is used up until 00:00 UTC."
    : /^ERR /.test(e?.message ?? "") ? e.message : "ERR internal error";

const worker = {
  async fetch(req, env) {
    const auth = req.headers.get("authorization") ?? "";
    if (!env.DB_TOKEN || env.DB_TOKEN.length < 32 || !(await same(auth, `Bearer ${env.DB_TOKEN}`))) return json(401, { error: "Unauthorized" });
    if (req.method !== "POST") return json(405, { error: "ERR use POST" });
    try {
      return await env.DB.get(env.DB.idFromName("points"), { locationHint: env.REGION || "enam" }).fetch(req);
    } catch (e) {
      console.error("[points-db]", e?.message);
      return json(400, { error: refusal(e) });
    }
  },
};
export default worker;

const b64 = (v) => {
  if (typeof v === "string") {
    if (v === "OK") return v;
    let s = "";
    const bytes = new TextEncoder().encode(v);
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return btoa(s);
  }
  return Array.isArray(v) ? v.map(b64) : v;
};

export class PointsDB extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.engine = new Engine((q, ...p) => ctx.storage.sql.exec(q, ...p).toArray());
    // once a day, delete what has expired
    ctx.blockConcurrencyWhile(async () => {
      if ((await ctx.storage.getAlarm()) === null) await ctx.storage.setAlarm(Date.now() + 86_400_000);
    });
  }
  async alarm() {
    this.ctx.storage.transactionSync(() => this.engine.sweep());
    await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
  }
  async fetch(req) {
    const path = new URL(req.url).pathname;
    let body;
    try {
      body = await req.json();
    } catch {
      return json(400, { error: "ERR invalid JSON" });
    }
    const many = path === "/pipeline" || path === "/multi-exec";
    if (!Array.isArray(body) || !body.length || (many && !body.every((c) => Array.isArray(c) && c.length))) return json(400, { error: "ERR expected a command" });
    const out = req.headers.get("upstash-encoding") === "base64" ? b64 : (v) => v;
    // a command that fails half way leaves nothing behind, in memory either
    const whole = (fn) => {
      try {
        return this.ctx.storage.transactionSync(fn);
      } catch (e) {
        this.engine.forget();
        throw e;
      }
    };
    const one = (c) => ({ result: out(whole(() => this.engine.run(c))) });
    try {
      if (!many) return json(200, one(body));
      if (path === "/multi-exec") return json(200, whole(() => body.map((c) => ({ result: out(this.engine.run(c)) }))));
      return json(200, body.map((c) => {
        try {
          return one(c);
        } catch (e) {
          return { error: refusal(e) };
        }
      }));
    } catch (e) {
      if (!/^ERR /.test(e?.message ?? "")) console.error("[points-db]", e?.message);
      return json(400, { error: refusal(e) });
    }
  }
}
