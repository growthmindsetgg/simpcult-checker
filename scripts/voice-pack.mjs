#!/usr/bin/env node
/**
 * Pack a rendered commentary-voice library into the site (ui/clips.ts reads it).
 *
 *   node scripts/voice-pack.mjs <library dir> <booth>      booth: fightNight | boxing | race
 *   node scripts/voice-pack.mjs --remove <booth>
 *
 * <library dir> holds manifest.json (the format in ui/clips.ts's ClipManifest, sprites named as
 * files in that dir) and the MP3 sprites. This copies them to public/voice/<booth>/ with the
 * library's content hash in every file name (manifest.<hash>.json, <booth>-<n>.<hash>.mp3),
 * removes the booth's older files, and records the hash in src/games/arena/ui/voiceLibrary.ts,
 * the list the site fetches from. It refuses a library whose template ids aren't templates in
 * the line files (src/games/arena/commentary/*Lines.ts): a renamed or reworded line would
 * otherwise go silent without anyone noticing. Coverage per show is checked by the tests
 * (voice-library.test.ts).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, templateIds } from "./voice-lib.mjs";

const LIB_TS = join(ROOT, "src/games/arena/ui/voiceLibrary.ts");
const BOOTHS = ["fightNight", "boxing", "race"];

function readLibrary() {
  const src = readFileSync(LIB_TS, "utf8");
  const body = src.slice(src.indexOf("= {") + 3, src.lastIndexOf("}"));
  const out = {};
  for (const m of body.matchAll(/(\w+):\s*"([0-9a-f]+)"/g)) out[m[1]] = m[2];
  return out;
}
function writeLibrary(lib) {
  const src = readFileSync(LIB_TS, "utf8");
  const entries = Object.keys(lib).sort().map((k) => `  ${k}: "${lib[k]}",`);
  const obj = entries.length ? `{\n${entries.join("\n")}\n}` : "{}";
  writeFileSync(LIB_TS, src.replace(/export const VOICE_LIBRARY: Readonly<Record<string, string>> = \{[\s\S]*?\};/, `export const VOICE_LIBRARY: Readonly<Record<string, string>> = ${obj};`));
}

const args = process.argv.slice(2);
if (args[0] === "--remove") {
  const booth = args[1];
  if (!BOOTHS.includes(booth)) throw new Error(`booth must be one of ${BOOTHS.join(", ")}`);
  rmSync(join(ROOT, "public/voice", booth), { recursive: true, force: true });
  const lib = readLibrary();
  delete lib[booth];
  writeLibrary(lib);
  console.log(`removed the ${booth} library`);
  process.exit(0);
}
const [dir, booth] = args;
if (!dir || !BOOTHS.includes(booth)) {
  console.error("usage: node scripts/voice-pack.mjs <library dir> <fightNight|boxing|race>");
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
if (manifest.version !== 1 || !Array.isArray(manifest.sprites) || !manifest.sprites.length) throw new Error("manifest.json: version 1 with sprites expected");

// every template id must be a template in the line files
const known = templateIds();
const ids = new Set([...Object.keys(manifest.lines ?? {}), ...Object.keys(manifest.whole ?? {}).map((k) => k.split("|")[0])]);
const stray = [...ids].filter((id) => !known.has(id));
if (stray.length) throw new Error(`${stray.length} template id(s) aren't templates in the line files (e.g. ${stray.slice(0, 5).join(", ")}): re-export the lines and render again`);

// segments point inside the sprites
const nS = manifest.sprites.length;
const segs = [];
for (const seats of Object.values(manifest.lines ?? {})) for (const l of Object.values(seats)) for (const p of l.parts) if (Array.isArray(p)) segs.push(p);
for (const seats of Object.values(manifest.values ?? {})) for (const hole of Object.values(seats)) for (const v of Object.values(hole)) for (const s of Object.values(v)) segs.push(s);
for (const s of Object.values(manifest.whole ?? {})) segs.push(s);
const bad = segs.filter((s) => !Array.isArray(s) || s.length !== 3 || !(s[0] >= 0 && s[0] < nS) || !(s[1] >= 0) || !(s[2] > 0));
if (bad.length) throw new Error(`${bad.length} bad segment(s), e.g. ${JSON.stringify(bad[0])}`);

// the content hash: the manifest and every sprite's bytes
const h = createHash("sha256").update(JSON.stringify(manifest));
const bytes = manifest.sprites.map((name) => {
  const p = join(dir, name);
  if (!existsSync(p)) throw new Error(`sprite missing: ${name}`);
  const b = readFileSync(p);
  h.update(b);
  return b;
});
const hash = h.digest("hex").slice(0, 10);

const out = join(ROOT, "public/voice", booth);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const names = manifest.sprites.map((_, i) => `${booth}-${i}.${hash}.mp3`);
bytes.forEach((b, i) => writeFileSync(join(out, names[i]), b));
writeFileSync(join(out, `manifest.${hash}.json`), JSON.stringify({ ...manifest, sprites: names }));
const lib = readLibrary();
lib[booth] = hash;
writeLibrary(lib);
const mb = bytes.reduce((t, b) => t + b.length, 0) / 1e6;
console.log(`packed ${booth}: ${ids.size} templates, ${segs.length} segments, ${nS} sprite(s), ${mb.toFixed(1)} MB, hash ${hash}`);
