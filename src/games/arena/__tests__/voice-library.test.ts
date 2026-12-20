/**
 * The recorded commentary voice's libraries (public/voice/<booth>/, listed in ui/voiceLibrary.ts).
 *  - The packer's template ids (scripts/voice-lib.mjs) are the player's (ui/clips.ts tplId), and it
 *    finds every template of every line file, so a library is checked against the real lines.
 *  - Every deployed library says every line of real live shows (the same functions production runs,
 *    at slots after every cutover), Chog's ring walks and every boost line included, so no show
 *    falls back to the device's voice for want of a clip.
 *  - Its lines fit the commentary's timing: a recorded line runs no longer than the time the
 *    schedule gives it (its hold and the breath after it), so lines don't cut each other off.
 * With no library deployed, only the first part runs.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { scriptFor, winnerFor } from "../fair";
import { liveLineup, liveScriptVersion } from "../live/schedule";
import { boostLines, boostCall, callsFor, COMMENTARY, walkoutCalls, type Call } from "../commentary";
import { FIGHT_LINES } from "../commentary/fightLines";
import { BOXING_LINES } from "../commentary/boxingLines";
import { RACE_LINES } from "../commentary/raceLines";
import { WALKOUT_LINES } from "../commentary/walkoutLines";
import { planMs, planShow, tplId, type ClipManifest } from "../ui/clips";
import { VOICE_LIBRARY } from "../ui/voiceLibrary";
import { fnvHex, templateIds, ROOT } from "../../../../scripts/voice-lib.mjs";

const hex = (s: string) => createHash("sha256").update(s).digest("hex");
const GAME_OF: Record<string, "chog-fight" | "moncock-fight" | "molandak-race"> = { fightNight: "chog-fight", boxing: "moncock-fight", race: "molandak-race" };

describe("the recorded voice's libraries", () => {
  it("the packer's template ids are the player's, and it finds every template in the line files", () => {
    for (const s of ["", "a", "{A} lands a {kind}!", "Iron Paw — what a night…"]) assert.equal(fnvHex(s), tplId(s));
    const ids: Set<string> = templateIds();
    for (const bank of [FIGHT_LINES, BOXING_LINES, RACE_LINES, WALKOUT_LINES]) for (const list of Object.values(bank)) for (const t of list) assert.ok(ids.has(tplId(t)), `the packer can't see the template: ${t}`);
  });

  for (const [booth, hash] of Object.entries(VOICE_LIBRARY)) {
    it(`${booth}: says every line of real live shows, in the time each line has`, async () => {
      const file = join(ROOT as string, "public/voice", booth, `manifest.${hash}.json`);
      assert.ok(existsSync(file), `listed but missing: ${file}`);
      const m = JSON.parse(readFileSync(file, "utf8")) as ClipManifest;
      for (const s of m.sprites) assert.ok(existsSync(join(ROOT as string, "public/voice", booth, s)), `sprite missing: ${s}`);
      const game = GAME_OF[booth];
      const missing: string[] = [];
      let lines = 0;
      let over = 0;
      const check = (calls: Call[], pace = 1) => {
        const { plans, missing: miss } = planShow(m, calls);
        for (const c of miss) if (missing.length < 15) missing.push(`${c.pool} [${c.voice}]: ${c.text}`);
        for (const [c, p] of plans) {
          lines++;
          if (planMs(p) > c.hold / pace + COMMENTARY.gapMs) over++;
        }
      };
      for (let i = 0; i < 60; i++) {
        const slot = 2000 + i;
        const seed = hex(`voice-lib:${booth}:${i}`);
        const lu = liveLineup(game, slot, hex(seed));
        const w = await winnerFor(game, lu, seed, `live-${game}-${slot}`, slot);
        const script = await scriptFor(game, lu, w, seed, `live-${game}-${slot}`, slot, liveScriptVersion(game, slot));
        check(callsFor(game, script as never, lu, { pace: 1 }));
        if (game === "chog-fight") check(walkoutCalls(lu, { slot }));
        if (game !== "molandak-race") for (const e of lu.entrants) for (let k = 0; k < boostLines(game, e.name).length; k++) {
          const b = boostCall(game, e.name, k);
          if (b) check([b]);
        }
      }
      assert.deepEqual(missing, [], `lines the library can't say (first ${missing.length})`);
      assert.ok(over / lines <= 0.02, `${over} of ${lines} recorded lines run longer than the schedule gives them`);
    });
  }
});
