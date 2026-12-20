/**
 * Chog Fight v3 (script version 5) is Chog-only and new rounds only. Everything a v2 fight show is
 * made of must stay exactly as it was before v3 existed, for Moncock Fight (every round, before and
 * after the Chog cutover) and for Chog's own earlier rounds:
 *  - the commentary (both booths, with and without a pick, at the reduced-motion pace),
 *  - the sound cues (name and time, spectator / won / lost),
 *  - the show clock (every field a v2 frame had, sampled every 97 ms; the plan's times, HP and stats).
 * Pinned from the code before the v3 work (commit 671e7a0 plus the uncommitted arena-polish tree),
 * with fixed seeds. New fields on the frame or the stats are left out of the digest on purpose.
 * One deliberate change since: the boxing booth's count over a knockdown now airs (boxing-count
 * test); Moncock's call was re-pinned for it alone (with that fix switched off it gave the old
 * digest, 20cb4c20…a8797), its cues and show clock are as before.
 * And the owner's human-excitement pass on the lines (bank.txt → phrasebank.json → gen-pools):
 * both calls re-pinned for the new wording only (with the old fightLines.ts / boxingLines.ts put
 * back they gave the digests before it, 81326cd7… and 4bdd29a4…); cues and show clock unchanged.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightScript, lineupFor } from "../engine";
import { fightCalls } from "../commentary";
import { fightFrame, fightPlan, showDuration, skipTo } from "../ui/timeline";
import { fightCues } from "../ui/conductor";

const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hexOf = (s: string) => createHash("sha256").update(s).digest("hex");
/** the fields a v2 frame had (v3 adds more) */
const OLD = ["phase", "round", "rounds", "nextRound", "roundClockMs", "roundLength", "roundLeftMs", "breakT", "cardT", "bellMs", "event", "eventT", "hp", "stats", "down", "momentum", "callout", "koT", "koMs", "koPart", "koCount", "replay"] as const;
const STAT = ["thrown", "landed", "big", "blocked", "dodged", "knockdowns", "damage"] as const;
const pickStats = (st: readonly Record<string, number>[]) => st.map((x) => STAT.map((k) => x[k]));

function digests(game: "moncock-fight" | "chog-fight") {
  const hc = createHash("sha256");
  const hq = createHash("sha256");
  const hf = createHash("sha256");
  for (let i = 0; i < 40; i++) {
    const lu = lineupFor(game, hexOf(`pin2-${game}:${i}`));
    const s = fightScript(bytesOf(`pin2-${game}-script:${i}`), i % 2);
    hc.update(JSON.stringify([fightCalls(s, lu), fightCalls(s, lu, { pick: i % 2 }), fightCalls(s, lu, { pick: 1 - (i % 2), picks: [0, 1], pace: 2.5 })]));
    for (const won of [null, true, false]) hq.update(JSON.stringify(fightCues(s, game, won).map((c) => [c.at, c.name])));
    const p = fightPlan(s);
    hf.update(JSON.stringify([showDuration(s), skipTo(s), p.koHit, p.koStart, p.total, p.roundStart, p.roundEnd, p.hpAfter, p.statsAfter.map((x) => pickStats(x as unknown as Record<string, number>[]))]));
    for (let ms = 0; ms <= p.total + 200; ms += 97) {
      const f = fightFrame(s, ms) as unknown as Record<string, unknown>;
      hf.update(JSON.stringify(OLD.map((k) => (k === "stats" ? pickStats(f[k] as Record<string, number>[]) : f[k]))));
    }
  }
  return { calls: hc.digest("hex"), cues: hq.digest("hex"), frames: hf.digest("hex") };
}

describe("v2 fight shows are untouched by Chog Fight v3", () => {
  it("Moncock Fight: the boxing booth's call, the sound cues and the show clock are byte-identical", () => {
    assert.deepEqual(digests("moncock-fight"), {
      calls: "19256a5801a9497ce8ca14dfe6d6e076745a10743d59bae343330e0e56d3ae1b",
      cues: "72ccb03ae003f9bd9038e233956cef7856b1492b77a4d18cb9531d1125c87b98",
      frames: "575080d1386fca5807d21e9604b41d9c6ab749351483eebef4f020a62a8cd7a7",
    });
  });
  it("Chog Fight v2 (rounds before the cutover): the fight-night call, the cues and the show clock are byte-identical", () => {
    assert.deepEqual(digests("chog-fight"), {
      calls: "9f2157b14b98e5040d2ca95071da2a900f51d2296b6dc3130b4b586c8638f00c",
      cues: "5bef83075593b94b7359da3ff94c4e8c8099fdd7335738221628b2c6d6eeda92",
      frames: "532e2a67bfa835838fc3d5c4471e54b7becb8903aadfe2e06da018d490beae42",
    });
  });
});
