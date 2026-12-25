/**
 * Puts the artwork's details into the site: reads the 421 metadata files of the finished collection and
 * writes src/lib/nft/collection.json, the small table /nft/<number> is built from.
 *
 *   node scripts/nft-data.mjs "<collection folder>" [founders whose picture may be shown, e.g. 1,3]
 *
 * The founders' three are left out until each of them has said yes to their picture (all of them have, so
 * the list is 1,2,3). A number that is missing from the table is shown behind a closed curtain.
 */
import fs from "node:fs";
import path from "node:path";

const [folder, shown = ""] = process.argv.slice(2);
if (!folder) throw new Error("Give the collection's folder.");
const agreed = new Set(shown.split(",").filter(Boolean).map(Number));

const traits = [];
const values = [];
const colours = [];
const rows = {};
const at = (list, x) => (list.indexOf(x) + 1 || list.push(x)) - 1;
for (let id = 1; id <= 421; id++) {
  const m = JSON.parse(fs.readFileSync(path.join(folder, "metadata", `${id}.json`), "utf8"));
  if (m.name !== `Simp Cult #${id}`) throw new Error(`${id}.json is called ${m.name}`);
  if (id <= 3 && !agreed.has(id)) continue;
  const row = [at(colours, m.background_color)];
  for (const { trait_type, value } of m.attributes) {
    // who a founder's mask shows is for them to tell, not for a public table
    if (trait_type === "Face") continue;
    const t = at(traits, trait_type);
    values[t] ??= [];
    row.push(t, at(values[t], value));
  }
  rows[id] = row;
}
const lines = Object.entries(rows).map(([id, row]) => `    "${id}": [${row.join(",")}]`);
fs.writeFileSync(
  "src/lib/nft/collection.json",
  `{\n  "colours": ${JSON.stringify(colours)},\n  "traits": ${JSON.stringify(traits)},\n  "values": [\n${values.map((v) => `    ${JSON.stringify(v)}`).join(",\n")}\n  ],\n  "rows": {\n${lines.join(",\n")}\n  }\n}\n`,
);
console.log(`${lines.length} written, ${421 - lines.length} behind the curtain`);
