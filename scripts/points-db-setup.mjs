/**
 * Puts the points database on Cloudflare's free plan and moves everyone's points into it, in the one
 * safe order: deploy, lock it with a new key, copy, read everything back and compare. Only when all
 * of it matches is the site told about it (POINTS_DB_URL / POINTS_DB_TOKEN on Vercel, Production);
 * the site starts using it at its next deploy. The old database is only read.
 *
 *   npx wrangler login                                      once, in your own browser
 *   node scripts/points-db-setup.mjs --rdb <export.rdb>     or --live once the old one answers again
 *
 * It refuses while the site can still change points in the old database: whatever changed between the
 * copy and the switch would be lost. Once the old database answers again, set POINTS_PAUSED=1 on Vercel
 * (Production), deploy, run this with --live, delete POINTS_PAUSED and deploy.
 *
 * Interrupted? Run the same line again with `--name <the name it printed> --resume`.
 * The key is made here, goes straight to Cloudflare and Vercel, and is never shown or saved.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copy, readLive, readRdb, rest, summary } from "./points-db-copy.mjs";

const arg = (f) => (process.argv.includes(f) ? process.argv[process.argv.indexOf(f) + 1] : null);
const has = (f) => process.argv.includes(f);
const root = path.resolve(import.meta.dirname, "..");
const CONFIG = path.join("cloudflare", "points-db", "wrangler.jsonc");

function run(cmd, args, { input, env } = {}) {
  // every argument is ours (no spaces, nothing from outside), so the shell Windows needs for npx is safe
  const r = spawnSync([cmd, ...args].join(" "), { cwd: root, shell: true, stdio: [input === undefined ? "inherit" : "pipe", "inherit", "inherit"], input, env: { ...process.env, ...env } });
  if (r.status !== 0) throw new Error(`"${cmd} ${args.slice(0, 3).join(" ")}" didn't finish (see above)`);
}

/** true while the live site can't reach its database (its limit, or POINTS_PAUSED), so nothing moves */
async function sitePaused() {
  const r = await fetch(`https://simpcult.com/api/points/season?check=${Date.now()}`);
  const j = await r.json().catch(() => null);
  return (r.status === 503 && j?.code === "storage-limit") || (r.ok && !!(j?.copyAt ?? j?.data?.copyAt));
}
const MOVING = "the live site can still change points in the old database. Pause it first (see the top of this file). The site was not switched.";

async function main() {
  const file = arg("--rdb");
  if (!file && !has("--live")) throw new Error("say where the points come from: --rdb <file> or --live");
  if (!fs.existsSync(path.join(root, ".vercel", "project.json"))) throw new Error("this folder isn't linked to the Vercel project yet: run `vercel link` first");
  const entries = file ? readRdb(fs.readFileSync(file)) : await readLive(rest(process.env.SIMPDB_KV_REST_API_URL, process.env.SIMPDB_KV_REST_API_TOKEN));
  const s = summary(entries);
  console.log(`\n1/4  Found ${s.wallets} wallets with ${s.points.toLocaleString("en-US")} points (${s.keys} keys).`);
  if (!s.wallets) throw new Error("no wallets in there: is it the right database? Nothing was changed.");
  if (s.rowsToWrite > 90_000) throw new Error(`that is ${s.rowsToWrite} rows, more than Cloudflare's free plan writes in a day. Nothing was changed.`);

  if (!(await sitePaused())) throw new Error(MOVING);

  // hard to guess, so nobody can burn the daily limit by knocking on an address read off the public repo
  const name = arg("--name") ?? `pdb-${randomBytes(9).toString("hex")}`;
  if (!/^[a-z0-9-]{8,50}$/.test(name)) throw new Error("--name: small letters, digits and dashes only");
  console.log(`\n2/4  Putting the database on Cloudflare as ${name}`);
  const log = path.join(os.tmpdir(), `${name}.ndjson`);
  fs.rmSync(log, { force: true });
  run("npx", ["wrangler@4", "deploy", "--config", CONFIG, "--name", name], { env: { WRANGLER_OUTPUT_FILE_PATH: log } });
  const done = fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((l) => l.type === "deploy");
  const url = done?.targets?.map((t) => (t.startsWith("http") ? t : `https://${t}`)).find((t) => t.endsWith(".workers.dev"));
  if (!url) throw new Error("Cloudflare gave no address for it");
  const token = randomBytes(32).toString("hex");
  run("npx", ["wrangler@4", "secret", "put", "DB_TOKEN", "--config", CONFIG, "--name", name], { input: token });

  console.log("\n3/4  Copying, then comparing every value");
  const to = rest(url, token);
  let last;
  for (let i = 0, inARow = 0; inARow < 6; i++) {
    // a new address and key take a while to reach every Cloudflare server: one good answer isn't enough
    inARow = await to([["SCAN", 0, "MATCH", "*", "COUNT", 1]]).then(() => inARow + 1, (e) => ((last = e.message), 0));
    if (i === 40) throw new Error(`it doesn't answer steadily yet (${last}). Run this again with --name ${name} --resume`);
    await new Promise((r) => setTimeout(r, 2_000));
  }
  if (last) console.log(`     (it first answered: ${last})`);
  const r = await copy(entries, to, { resume: has("--resume"), log: (m) => console.log(`     ${m}`) });
  if (r.different.length) throw new Error(`${r.different.length} of ${r.keys} values don't match. The site was not switched. Run this again with --name ${name} --resume`);
  console.log(`     All ${r.keys} values match.`);
  // the copy used up part of today's writes: the site's meter has to know, or it would let the games use them again
  const day = new Date().toISOString().slice(0, 10);
  await to([["HSET", `usage:${day.slice(0, 7)}`, `${day}:other`, s.rowsToWrite]]);

  if (!(await sitePaused())) throw new Error(MOVING);
  console.log("\n4/4  Telling the site");
  run("vercel", ["env", "add", "POINTS_DB_URL", "production", "--force", "--yes"], { input: url });
  run("vercel", ["env", "add", "POINTS_DB_TOKEN", "production", "--sensitive", "--force", "--yes"], { input: token });
  console.log("\nDone. The site uses it from its next deploy. To go back: delete both POINTS_DB_ settings on Vercel and deploy again.");
}
main().catch((e) => {
  console.error("\nStopped:", e.message);
  process.exitCode = 1;
});
