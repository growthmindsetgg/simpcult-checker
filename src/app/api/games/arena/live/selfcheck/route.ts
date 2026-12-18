import { NextResponse } from "next/server";
import { kv, MemoryKV } from "@/lib/server/store";
import { kvContract, type KvReport } from "@/games/arena/live/kvContract";

export const dynamic = "force-dynamic";

declare global {
  var __simpKvCheck: { dep: string; at: number; report: KvReport } | undefined;
}

/**
 * GET → does this deployment's store behave the way the live arena needs? Runs the KV contract
 * (the live core's hash commands and locks, on throwaway keys) against the real store once per
 * deployment and keeps the report for 30 days; every later call reads it back (one command, or
 * none from this instance's memory). Public and cheap, so it can be checked right after a deploy.
 */
export async function GET() {
  const dep = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || "local";
  const env = process.env.VERCEL_ENV ?? "development";
  const memo = globalThis.__simpKvCheck;
  if (memo && memo.dep === dep) return NextResponse.json({ deployment: dep, env, cached: true, at: memo.at, ...memo.report }, { status: memo.report.ok ? 200 : 500, headers: { "cache-control": "no-store" } });
  try {
    const store = kv();
    const key = `selftest:kv:report:${dep}`;
    let rec = await store.get<{ at: number; report: KvReport }>(key);
    let cached = true;
    if (!rec) {
      // one runner per deployment; anyone else gets "running" for the few hundred ms it takes
      if (!(await store.setnx(`${key}:lock`, 1, 60))) return NextResponse.json({ deployment: dep, env, running: true }, { status: 202, headers: { "cache-control": "no-store" } });
      const report = await kvContract(store, new MemoryKV(), `selftest:kv:${dep}:`);
      rec = { at: Date.now(), report };
      cached = false;
      await store.set(key, rec, 30 * 24 * 3600);
      if (!report.ok) console.error("[live/selfcheck] store contract FAILED", JSON.stringify(report.steps.filter((s) => !s.ok)));
    }
    globalThis.__simpKvCheck = { dep, ...rec };
    return NextResponse.json({ deployment: dep, env, cached, at: rec.at, ...rec.report }, { status: rec.report.ok ? 200 : 500, headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[live/selfcheck]", e);
    return NextResponse.json({ deployment: dep, env, ok: false, error: "store unreachable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
