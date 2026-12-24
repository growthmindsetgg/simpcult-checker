/**
 * Web-sized copies of the collection's artwork, into public/nft/v1:
 *   NNN.webp (1000 px), s/NNN.webp (320 px) and NNN.mp4 (720 px, five seconds, no sound).
 *
 *   node scripts/nft-media.mjs "<collection folder>" [numbers, e.g. 1,3]
 *
 * Without numbers it does #4 to #421. #1, #2 and #3 are portraits of real people: add one only once
 * that person has said yes, together with scripts/nft-data.mjs. Needs ffmpeg. All of them take about
 * an hour and a half. Browsers keep these files for a year, so a changed picture needs a new folder
 * (MEDIA in src/lib/nft/media.ts).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import sharp from "sharp";

const [from, only] = process.argv.slice(2);
const OUT = "public/nft/v1";
if (!from || !existsSync(`${from}/images`) || !existsSync(`${from}/animations`)) {
  console.error('Usage: node scripts/nft-media.mjs "<collection folder>" [numbers]');
  process.exit(1);
}
mkdirSync(`${OUT}/s`, { recursive: true });
const ids = (only ? only.split(",") : Array.from({ length: 418 }, (_, i) => i + 4)).map((n) => String(Number(n)).padStart(3, "0"));

/** `n` at a time */
async function each(n, work) {
  const queue = [...ids];
  await Promise.all(Array.from({ length: n }, async () => { while (queue.length) await work(queue.shift()); }));
}

await each(6, async (id) => {
  const picture = sharp(`${from}/images/${id}.png`);
  await picture.clone().resize(1000, 1000, { kernel: "lanczos3" }).webp({ quality: 82, effort: 6 }).toFile(`${OUT}/${id}.webp`);
  await picture.clone().resize(320, 320, { kernel: "lanczos3" }).webp({ quality: 74, effort: 6 }).toFile(`${OUT}/s/${id}.webp`);
});
console.log(`${ids.length} pictures`);

const FLAGS = "-an -vf scale=720:720:flags=lanczos -c:v libx264 -preset slower -crf 32 -threads 3 -pix_fmt yuv420p -movflags +faststart -map_metadata -1".split(" ");
await each(4, (id) =>
  new Promise((ok, no) => {
    const p = spawn("ffmpeg", ["-y", "-v", "error", "-i", `${from}/animations/${id}.mp4`, ...FLAGS, `${OUT}/${id}.mp4`], { stdio: "inherit" });
    p.on("error", no);
    p.on("exit", (code) => (code ? no(new Error(`ffmpeg stopped at ${id}`)) : ok()));
  }),
);
console.log(`${ids.length} videos`);
