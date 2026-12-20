// Runs the project's own commentary tests with the phrase bank's lines swapped into the engine's
// pools at runtime (src/ is not modified). BANK_FIGHT=chog-fight | moncock-fight picks which fight
// bank replaces FIGHT_LINES (Moncock reuses the same fight engine, so the same rules apply).
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const repo = process.cwd();
const mod = (p) => pathToFileURL(join(repo, p)).href;
const bank = JSON.parse(readFileSync(process.env.BANK_JSON, "utf8"));
const fightKey = process.env.BANK_FIGHT || "chog-fight";

const { RACE_LINES } = await import(mod("src/games/arena/commentary/raceLines.ts"));
const { FIGHT_LINES, SHOTS, KIND_WORD } = await import(mod("src/games/arena/commentary/fightLines.ts"));
const { WALKOUT_LINES } = await import(mod("src/games/arena/commentary/walkout.ts"));

function swap(target, pools) {
  for (const k of Object.keys(target)) delete target[k];
  for (const [k, v] of Object.entries(pools)) target[k] = v.map((e) => e.text);
}
swap(RACE_LINES, bank["molandak-race"]);
swap(FIGHT_LINES, bank[fightKey]);
swap(WALKOUT_LINES, bank["chog-walkout"]);
if (fightKey === "moncock-fight") {
  const s = bank._shots["moncock-fight"];
  for (const k of Object.keys(SHOTS)) SHOTS[k] = s.SHOTS[k];
  for (const k of Object.keys(KIND_WORD)) KIND_WORD[k] = s.KIND_WORD[k];
}
console.log(`swapped in: race ${Object.keys(RACE_LINES).length} pools, fight (${fightKey}) ${Object.keys(FIGHT_LINES).length} pools, walkout ${Object.keys(WALKOUT_LINES).length} pools`);

await import(mod("src/games/arena/__tests__/commentary.test.ts"));
await import(mod("src/games/arena/__tests__/commentary-walkout.test.ts"));
