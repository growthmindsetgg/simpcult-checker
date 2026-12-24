// Writes the engine's pool files (raceLines.ts, fightLines.ts, boxingLines.ts, walkoutLines.ts)
// from the skill's phrasebank.json, lines grouped by the tier they were written for.
// Usage: node gen-pools.mjs <repo>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const repo = process.argv[2];
const bank = JSON.parse(readFileSync(join(repo, ".claude/skills/live-commentary/references/phrasebank.json"), "utf8"));
const out = join(repo, "src/games/arena/commentary");

const q = (s) => JSON.stringify(s);

/** pools of one game in order, new pools spliced in after `after`, merged pools folded in, lines dropped */
function build(game, { add = [], merge = {}, drop = new Set(), dropPools = new Set() }) {
  const base = bank[game];
  const fresh = bank._newPools[game] ?? {};
  const order = [];
  const pools = {};
  for (const [k, lines] of Object.entries(base)) {
    pools[k] = [...lines];
    order.push(k);
  }
  for (const [name, after] of add) {
    if (!fresh[name]) throw new Error(`no new pool ${game}/${name}`);
    pools[name] = [...fresh[name].lines];
    const at = order.indexOf(after);
    if (at < 0) throw new Error(`no pool ${after}`);
    // after `after` and any new pools already placed after it
    let i = at + 1;
    while (i < order.length && add.some(([n, a]) => n === order[i] && a === after)) i++;
    order.splice(i, 0, name);
  }
  for (const [from, into] of Object.entries(merge)) {
    if (!fresh[from]) throw new Error(`no new pool ${game}/${from}`);
    pools[into].push(...fresh[from].lines);
  }
  for (const k of Object.keys(fresh)) {
    if (!pools[k] && !merge[k] && !dropPools.has(k)) throw new Error(`new pool ${game}/${k} neither wired nor dropped`);
  }
  for (const k of order) {
    const before = pools[k].length;
    pools[k] = pools[k].filter((l) => !drop.has(l.text));
    if (pools[k].length !== before) console.log(`  ${game}/${k}: dropped ${before - pools[k].length}`);
  }
  return { order, pools };
}

function emitBank(name, { order, pools }, indent = "  ") {
  const lines = [`export const ${name}: Bank = {`];
  for (const k of order) {
    const byTier = { 0: [], 1: [], 2: [], 3: [] };
    for (const l of pools[k]) byTier[l.tier].push(l.text);
    const key = /^[a-z]+$/i.test(k) ? k : q(k);
    lines.push(`${indent}${key}: {`);
    for (const t of [0, 1, 2, 3]) {
      const ls = byTier[t];
      if (!ls.length) continue;
      const one = `${indent}${indent}${t}: [${ls.map(q).join(", ")}],`;
      if (ls.length === 1 && one.length <= 150) lines.push(one);
      else {
        lines.push(`${indent}${indent}${t}: [`);
        for (const s of ls) lines.push(`${indent}${indent}${indent}${q(s)},`);
        lines.push(`${indent}${indent}],`);
      }
    }
    lines.push(`${indent}},`);
  }
  lines.push("};");
  return lines.join("\n");
}

const count = ({ order, pools }) => order.reduce((a, k) => a + pools[k].length, 0);

/* ── the two-person booth's pools (v0.6), per game, in bank order ── */
// (booth.ts: the hand-over `throw` and the analyst's colour.* pools; boost.ts: the `boost` call)
const boothPools = (game) => Object.keys(bank._newPools[game] ?? {}).filter((k) => k === "throw" || k === "boost" || k.startsWith("colour."));
const BOOTH_RACE = boothPools("molandak-race");
const BOOTH_CHOG = boothPools("chog-fight");
const BOOTH_MONCOCK = boothPools("moncock-fight");
const BOOTH_WALK = boothPools("chog-walkout");

/* ── the Derby ── */
const race = build("molandak-race", {
  add: [
    ["lead.fav", "lead"],
    ["lead.outsider", "lead"],
    ["surge.home", "surge"],
    ["surge.field", "surge"],
    ["line.wire", "line.wide"],
    ["line.fromBack", "line.wide"],
    ["line.fav", "line.wide"],
    ["line.outsider", "line.wide"],
    // the two-person booth (v0.6)
    ...BOOTH_RACE.map((k) => [k, "placings.two"]),
  ],
  merge: { "photo.named": "photo", "straight.three": "straight" },
});

/* ── Chog Fight ── */
const chog = build("chog-fight", {
  add: [
    ["feel.early", "feel"],
    ["feel.late", "feel"],
    ["control.still", "control"],
    ["down.again", "down"],
    // Chog Fight v3 (script v5): wrestling, flying moves, the pin and the judges
    ...["takedown", "takedown.cover", "stuffed", "ground", "flying", "flying.cover", "flying.miss", "cover", "nearFall", "nearFall.one", "pin", "winner.pin", "distance", "judges", "scorecard", "scorecard.last", "suspense", "suspense.split", "raise", "raise.split"].map((k) => [k, "verdict"]),
    // Chog Fight v6: the climb to the top rope, and the move off it
    ...["flying.climb", "flying.top", "flying.top.cover", "flying.top.miss"].map((k) => [k, "verdict"]),
    // the two-person booth (v0.6): the play-by-play's hand-over and the analyst's pools (woven in by booth.ts)
    ...BOOTH_CHOG.map((k) => [k, "verdict"]),
    // the long breaks between rounds: the replay, and the corners clearing
    ["rest.replay", "roundEnd.even"],
    ["rest.out", "roundEnd.even"],
  ],
});

/* ── Moncock Fight ── */
const moncock = build("moncock-fight", {
  add: [
    ["feel.early", "feel"],
    ["feel.late", "feel"],
    ["jab", "stats"],
    ["accuracy", "stats"],
    ["down.again", "down"],
    ["count", "down"],
    ["card", "roundEnd.even"],
    ["card.level", "roundEnd.even"],
    // the two-person booth (v0.6)
    ...BOOTH_MONCOCK.map((k) => [k, "verdict"]),
    // the long breaks between rounds: the replay, and the corners clearing
    ["rest.replay", "roundEnd.even"],
    ["rest.out", "roundEnd.even"],
  ],
  dropPools: new Set(["body", "rail", "decision"]),
  drop: new Set([
    // echoes a famous call: kept out of the boxing booth (Chog keeps its own line)
    "Down goes {b}!",
    "Down goes {b}! {Shot} from {a}!",
    // claims {a} throws less than {b}, a fact the accuracy slot doesn't check
    "{a} is throwing less but landing {pa}.",
  ]),
});

/* ── the ring walks ── */
const walk = build("chog-walkout", { add: BOOTH_WALK.map((k) => [k, "pick"]), dropPools: new Set(["form"]) });

const banner = (what) => `/*
 * ${what}
 *
 * The lines come from the commentary research's phrase bank
 * (.claude/skills/live-commentary/references/phrasebank.json, the source of truth: a line added
 * here goes there too). Each pool lists its lines by the tier they were written for: 0 steady,
 * 1 lifted, 2 surge, 3 peak. The dealer (core.ts) deals a moment from the lines of its own tier
 * first, and widens to the nearest tier when that tier has fewer than
 * COMMENTARY.intensity.minTierLines lines left that fit (config.ts).`;

const CHOG_SHOTS = {
  jab: ["a stiff jab", "a snapping jab", "a sharp jab", "a hard jab", "a straight jab", ...bank._shots["chog-fight"].SHOTS.jab],
  hook: ["a big hook", "a thudding hook", "a heavy hook", "a looping hook", "a crunching hook", ...bank._shots["chog-fight"].SHOTS.hook],
  kick: ["a big kick", "a thudding kick", "a front kick", "a heavy kick", "a crunching kick", ...bank._shots["chog-fight"].SHOTS.kick],
  slam: ["the hammer fist", "a double-fisted hammer", "an overhead smash", "a crushing hammer blow", ...bank._shots["chog-fight"].SHOTS.slam],
};
const shots = (name, S) => `export const ${name}: Readonly<Record<BlowKind, readonly string[]>> = {\n${Object.entries(S).map(([k, v]) => `  ${k}: [${v.map(q).join(", ")}],`).join("\n")}\n};`;
const kindWord = (name, K) => `export const ${name}: Readonly<Record<BlowKind, string>> = { ${Object.entries(K).map(([k, v]) => `${k}: ${q(v)}`).join(", ")} };`;

writeFileSync(
  join(out, "raceLines.ts"),
  `${banner("The Derby race caller's lines, by pool.")}
 *
 * Placeholders: {a} the runner the line is about (the leader, the one making the move), {b} the
 * other one (second, the one passed, the leader being chased), {c} third, {z} the back marker,
 * {gap} a distance ("a length and a half"), {gapz} the back marker's deficit, {place} a place
 * ("third"), {from} the winner's place at the bell, {x}/{y} the two in a photo in lane order (a
 * photo line never knows the winner), {n} the field size ("seven"), {trip} ("three laps"),
 * {lap}/{laps}/{done}/{togo} lap numbers in words, {p}/{pp} the viewer's pick and its place. A
 * capital ({A}, {Gap}) capitalises the value. A template is only dealt when every placeholder it
 * names is known, so a pool can mix lines that need more or fewer facts: the \`straight\` lines
 * naming {c} are dealt only when the third is close (race.ts), the \`photo\` lines naming {x}/{y}
 * whenever a photo is called.
 *
 * House style: short, present tense, real racecourse language; never say who wins before the
 * line; never a runner's name as an ordinary word (several runners are called after things:
 * see the commentary test).
 */
import { tiered, type Bank } from "./core";

${emitBank("RACE_BANK", race)}

export const { lines: RACE_LINES, tiers: RACE_TIERS } = tiered(RACE_BANK);
`,
);

writeFileSync(
  join(out, "fightLines.ts"),
  `${banner("Chog Fight's fight-night lines, by pool (the boxing booth's are boxingLines.ts).")}
 *
 * Placeholders: {a} the fighter the line is about (the one landing, in control, getting up,
 * hurt…), {b} the other one, {red}/{blue} the corners, {fav}/{dog} the favourite and the underdog,
 * {shot} the blow as a phrase with its article ("a heavy hook"), {kind} the blow's plain name
 * ("hook"), {n} a count of shots, {round} the round in words, {count} the referee's count,
 * {downs} which knockdown it is for {b} ("second"), {la}/{lb} strikes landed, {p} the viewer's
 * pick and {pl}/{ol} its landed and its opponent's. A capital ({Shot}) capitalises the value.
 * Chog Fight v3 (wrestling, the pin, the judges): {move} a takedown, throw or flying move with
 * its article ("a suplex", MOVES), {score} a judge's card, high score first and in words
 * ("twenty-nine, twenty-eight": never whose it is, so the cards don't give the decision away).
 * In the near-fall pools {a} is the one kicking out; in stuffed, the one stuffing the shot.
 * The two-person booth (v0.6, booth.ts weaves the colour.* pools and throw in): {pbp} / {col} the
 * booth's own names (Dutch, Kat), {spec} a fighter's specialty. Chog v6: the flying.climb and
 * flying.top pools are only for a move off the top rope (TOP_MOVES), and only they say so.
 *
 * House style: fight night, larger than life; never say who wins before the knockout lands (v3:
 * the knockout, the pin's three or the hand raise); the suspense before the raise never says
 * "winner" or names anyone; never a fighter's name as an ordinary word (see the commentary test).
 */
import type { BlowKind, FlyingKind, TakedownKind } from "../engine";
import { tiered, type Bank } from "./core";

/** how a blow is said, with its article; one is dealt per line */
${shots("SHOTS", CHOG_SHOTS)}
${kindWord("KIND_WORD", { jab: "jab", hook: "hook", kick: "kick", slam: "hammer fist" })}
/** Chog Fight v3: a takedown, a throw or a flying move said with its article ({move}); one is dealt per line */
export const MOVES: Readonly<Record<TakedownKind | FlyingKind, readonly string[]>> = {
${Object.entries(bank._shots["chog-fight"].MOVES).map(([k, v]) => `  ${/^[a-z]+$/i.test(k) ? k : q(k)}: [${v.map(q).join(", ")}],`).join("\n")}
};
/** Chog Fight v6: a move off the top rope ({move} in the flying.top pools; its {shot} adds "off the top"); one is dealt per line */
export const TOP_MOVES: Readonly<Record<FlyingKind, readonly string[]>> = {
${Object.entries(bank._shots["chog-fight"].TOP).map(([k, v]) => `  ${/^[a-z]+$/i.test(k) ? k : q(k)}: [${v.map(q).join(", ")}],`).join("\n")}
};

${emitBank("FIGHT_BANK", chog)}

export const { lines: FIGHT_LINES, tiers: FIGHT_TIERS } = tiered(FIGHT_BANK);
`,
);

writeFileSync(
  join(out, "boxingLines.ts"),
  `${banner("Moncock Fight's boxing-booth lines, by pool: the same fight engine as Chog (fight.ts), a different sport on the microphone.")}
 *
 * Placeholders as fightLines.ts, plus {score} the booth's own card ("one round to none", "one
 * round apiece"), {nj} jabs landed this round, {pa} accuracy ("sixty percent").
 *
 * House style: a professional boxing broadcast from the pit. Crisp and technical, full stops in
 * the run of play; it lifts to exclamations on big shots, knockdowns, the last round and late
 * drama. Never a Chog line here, and "the pit", "the sand" for the ring and the canvas. Left out
 * of the bank's Moncock lines: "Down goes {b}!" (it echoes a famous call), "{a} is throwing less
 * but landing {pa}." (the slot doesn't check who throws less), and the body, rail and decision
 * pools (the script has no target or position facts, and every fight ends by knockout).
 */
import type { BlowKind } from "../engine";
import { tiered, type Bank } from "./core";

/** the boxing booth's punch words (a slam is the leaping, wing-flapping overhand) */
${shots("BOXING_SHOTS", bank._shots["moncock-fight"].SHOTS)}
${kindWord("BOXING_KIND_WORD", bank._shots["moncock-fight"].KIND_WORD)}

${emitBank("BOXING_BANK", moncock)}

export const { lines: BOXING_LINES, tiers: BOXING_TIERS } = tiered(BOXING_BANK);
`,
);

writeFileSync(
  join(out, "walkoutLines.ts"),
  `${banner("Chog Fight's ring-walk lines (walkout.ts calls them), by pool.")}
 *
 * Placeholders: {red}/{blue} the corners, {a} the fighter walking and {b} the other, {fav}/{dog}
 * the favourite and the underdog. Only facts that are public while betting is open, never the
 * outcome. (The bank's \`form\` pool waits for a win streak in the lineup.)
 */
import { tiered, type Bank } from "./core";

${emitBank("WALKOUT_BANK", walk)}

export const { lines: WALKOUT_LINES, tiers: WALKOUT_TIERS } = tiered(WALKOUT_BANK);
`,
);

console.log("race", race.order.length, "pools", count(race), "lines");
console.log("chog", chog.order.length, "pools", count(chog), "lines");
console.log("moncock", moncock.order.length, "pools", count(moncock), "lines");
console.log("walkout", walk.order.length, "pools", count(walk), "lines");
