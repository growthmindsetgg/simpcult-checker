import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";

// A picture saved as text still looks like a file, and only a visitor sees that it's broken.
test("every picture of the casino and the games opens", async () => {
  const files = ["public/casino", "public/games", "src/games"].flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => /\.(webp|avif|png|jpe?g)$/.test(f)).map((f) => join(dir, f)));
  assert.ok(files.length > 10);
  for (const f of files) await assert.doesNotReject(sharp(f).stats(), f);
});
