/**
 * The rules popup's text (src/lib/rules) must say exactly what the code does: every figure comes
 * from the config that enforces it, the right return for each game (only the arena rounds down),
 * who earns real points includes the 50+ transactions path, the guest trial is described only while
 * it's on, and the corner colours match the 3D rings. A rule change in a config shows up here.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHOG_ENDINGS, FIGHT_CORNERS, RULES_GAMES, cornerName, cornerOf, isRulesGame, keyParts, rulesFor, rulesStorageKey } from "../index";

const { BET_STEPS: SLOT_STEPS, TARGET_RTP: SLOT_RTP } = await import("@/games/slot/config");
const { MAX_TOTAL: RL_MAX, TARGET_RTP: RL_RTP, CHIPS } = await import("@/games/roulette/config");
const { BET_STEPS: BJ_STEPS, TARGET_RTP: BJ_RTP } = await import("@/games/blackjack/config");
const { BET_STEPS: LIVE_STEPS, CHOG_V3, CHOG_V6, CHOG_SPECIALTY_KEYS, SPECIALTY_INFO, TARGET_RTP: ARENA_RTP, MIN_MULTIPLIER } = await import("@/games/arena/config");
const { LIVE, LIVE_BETS, cycleMsOf, liveScriptVersion, slotAt } = await import("@/games/arena/live/schedule");
const { GUEST_TRIAL } = await import("@/games/shared/guest");
const { eligibleShort } = await import("@/lib/eligible");
const { POINTS_CONFIG } = await import("@/lib/points/config");
const { CORNER } = await import("@/games/arena/ui/three/looks");

const text = (g: Parameters<typeof rulesFor>[0], now?: number) =>
  rulesFor(g, now)
    .steps.flatMap((s) => [s.title, ...s.lines])
    .join("\n");
const fmt = (n: number) => n.toLocaleString("en-US");
/** "10, 25 and 50": the list the rules text writes */
const listed = (xs: readonly number[]) => `${xs.slice(0, -1).map(fmt).join(", ")} and ${fmt(xs[xs.length - 1])}`;

describe("rules: every game has a full set", () => {
  it("covers the three solo tables and the three live games", () => {
    assert.deepEqual([...RULES_GAMES].sort(), ["blackjack", "chog-fight", "molandak-race", "moncock-fight", "roulette", "slot"]);
    for (const g of RULES_GAMES) {
      assert.ok(isRulesGame(g));
      const r = rulesFor(g);
      assert.equal(r.game, g);
      assert.ok(r.steps.length >= 4, `${g}: at least 4 steps`);
      for (const s of r.steps) {
        assert.ok(s.title.length > 0 && s.lines.length > 0, `${g}: an empty step`);
        for (const l of s.lines) assert.ok(!/undefined|NaN|\[object/.test(l), `${g}: "${l}"`);
      }
      assert.match(rulesStorageKey(g), new RegExp(`^simp:rules:${g}$`));
    }
    assert.equal(isRulesGame("poker"), false);
  });
});

describe("rules: words about keys are marked, so a touch screen can leave them out", () => {
  const KEYS = /Space|Ctrl|\bKeys\b|\bpress\b/;
  it("cuts them out and leaves a whole sentence", () => {
    const touch = (l: string) => keyParts(l).filter((p) => !p.keys).map((p) => p.text).join("");
    for (const g of RULES_GAMES)
      for (const l of rulesFor(g).steps.flatMap((s) => s.lines)) {
        assert.equal(keyParts(l).map((p) => p.text).join(""), l);
        assert.doesNotMatch(touch(l), KEYS, `${g}: "${l}"`);
        if (!KEYS.test(l)) assert.equal(touch(l), l);
      }
    const slot = rulesFor("slot").steps[0].lines;
    assert.equal(touch(slot[slot.length - 1]), "Tap Spin (or pull the lever).");
    const roulette = rulesFor("roulette").steps[0].lines;
    assert.equal(touch(roulette[roulette.length - 1]), "Spin when ready. Undo, Clear, Rebet and Double sit by the felt.");
  });
});

describe("rules: stakes, limits and returns come from each game's config", () => {
  it("the machine: its bet steps, 96.1%, never rounded", () => {
    const t = text("slot");
    assert.ok(t.includes(listed(SLOT_STEPS)));
    assert.ok(t.includes(`${(SLOT_RTP * 100).toFixed(1)}%`));
    assert.match(t, /Nothing is rounded/);
    assert.doesNotMatch(t, /96\.5%|rounded down/);
  });
  it("roulette: its table limits, its chips, 36/37", () => {
    const t = text("roulette");
    assert.ok(t.includes(`to ${fmt(RL_MAX)} points a spin`));
    assert.ok(t.includes(listed(CHIPS)));
    assert.ok(t.includes(`${(RL_RTP * 100).toFixed(2)}%`));
    assert.match(t, /Straight \(one number\): 35 to 1/);
    assert.doesNotMatch(t, /96\.5%|rounded down/);
  });
  it("21: its bet steps, 3 to 2, about 99.5%", () => {
    const t = text("blackjack");
    assert.ok(t.includes(listed(BJ_STEPS)));
    assert.match(t, /Blackjack pays 3 to 2/);
    assert.ok(t.includes(`about ${(BJ_RTP * 100).toFixed(1)}%`));
    assert.doesNotMatch(t, /96\.5%|rounded down/);
  });
  it("live games: the stake chips, the limits, the cancel window, 96.5% rounded down", () => {
    for (const g of ["chog-fight", "moncock-fight", "molandak-race"] as const) {
      const t = text(g);
      assert.ok(t.includes(listed(LIVE_STEPS)), g);
      assert.ok(t.includes(`up to ${fmt(LIVE_BETS.maxPerPick)} points on one`), g);
      assert.ok(t.includes(`${LIVE_BETS.maxStakes} stakes a round`), g);
      assert.ok(t.includes(`within ${LIVE_BETS.cancelMs / 1000} seconds of placing it`), g);
      assert.ok(t.includes(`last ${(LIVE_BETS.cancelCutoffMs - LIVE.clientGraceMs) / 1000} seconds before bets close`), g);
      assert.ok(t.includes(`Bets close ${LIVE.clientGraceMs / 1000} seconds before the start`), g);
      assert.ok(t.includes(`every ${cycleMsOf(slotAt(g, Date.now())) / 60_000} minutes`), g);
      assert.ok(t.includes(`at most ${(ARENA_RTP * 100).toFixed(1)}%`), g);
      assert.ok(t.includes(`×${MIN_MULTIPLIER.toFixed(2)}`), g);
      assert.match(t, /rounded down to a whole point/, g);
      assert.match(t, /returns 240 if it wins, your stake included/, g);
      assert.ok(t.includes(`live-${g}-<round>`), g);
    }
    assert.match(text("molandak-race"), /Back up to three different runners/);
    assert.match(text("chog-fight"), /Back one corner or both/);
  });
});

describe("rules: the fights", () => {
  it("name RED CORNER (entrant 0, left) and BLUE CORNER (entrant 1, right)", () => {
    for (const g of ["chog-fight", "moncock-fight"] as const) assert.match(text(g), /RED CORNER \(left\) against BLUE CORNER \(right\)/);
    assert.doesNotMatch(text("molandak-race"), /CORNER/);
  });
  it("Chog: every v3 ending has words (a new ending needs its rules line)", () => {
    for (const k of Object.keys(CHOG_V3.ending)) assert.ok(CHOG_ENDINGS[k as keyof typeof CHOG_ENDINGS], `no words for the ${k} ending`);
    assert.match(text("chog-fight"), /a knockout, a pin or the judges' decision\. Never a draw\./);
  });
  it("the fight scripts the text describes are the ones live now (Chog v5, v6, v7 or 9, Moncock 3 or 10: KO in the last round)", () => {
    // a new script version needs its rules looked at: this fails until the text knows it
    const now = Date.now();
    // (9 and 10 are the same fights with longer rests, from LIVE.rests.at)
    assert.ok([5, 6, 7, 9].includes(liveScriptVersion("chog-fight", slotAt("chog-fight", now))));
    assert.ok([3, 10].includes(liveScriptVersion("moncock-fight", slotAt("moncock-fight", now))));
    assert.match(text("moncock-fight"), /settled by a knockout in the last one/);
  });
  it("Chog v6: every specialty ends in a v3 ending, and the specialties are named only once v6 is on", () => {
    for (const k of CHOG_SPECIALTY_KEYS) for (const e of Object.keys(CHOG_V6.style[k].ending)) assert.ok(CHOG_ENDINGS[e as keyof typeof CHOG_ENDINGS], `${k}: no words for ${e}`);
    const v6At = LIVE.chogV6.at + 2 * LIVE.cycleMs;
    // the version follows the schedule (a dev build may move the cutover earlier: then both read v6)
    const before = Date.UTC(2026, 11, 20, 14, 0, 0);
    const v6Before = liveScriptVersion("chog-fight", slotAt("chog-fight", before)) === 6;
    assert.equal(liveScriptVersion("chog-fight", slotAt("chog-fight", v6At)), 6);
    const after = text("chog-fight", v6At);
    assert.match(after, /Every fighter has a specialty \(/);
    assert.match(after, /never its chance or its price/);
    for (const k of CHOG_SPECIALTY_KEYS) assert.ok(after.includes(SPECIALTY_INFO[k].label.toLowerCase()), k);
    if (!v6Before) assert.doesNotMatch(text("chog-fight", before), /specialty/);
  });
  it("the corner colours are the 3D rings' (ui/three/looks.ts CORNER)", () => {
    assert.deepEqual(
      FIGHT_CORNERS.map((c) => c.color),
      [...CORNER],
    );
    assert.equal(cornerOf(0)?.short, "RED");
    assert.equal(cornerOf(1)?.short, "BLUE");
    assert.equal(cornerOf(2), null);
    assert.equal(cornerName(0, "Spike"), "RED · Spike");
    assert.equal(cornerName(1, "Brick"), "BLUE · Brick");
    assert.equal(cornerName(1, "Bolt", false), "Bolt");
  });
});

describe("rules: who plays for what", () => {
  it("real points: the eligibility list and the 50+ transactions path, on every game", () => {
    for (const g of RULES_GAMES) {
      const t = text(g);
      assert.ok(t.includes(eligibleShort()), g);
      assert.ok(t.includes(`${POINTS_CONFIG.tx.activeUser}+ Monad transactions count too`), g);
      assert.match(t, /play points, never money/, g);
    }
  });
  it("the guest trial: three tries on each game, its pretend points", () => {
    for (const g of RULES_GAMES) {
      const t = text(g);
      if (!GUEST_TRIAL.enabled) {
        assert.doesNotMatch(t, /guest/i, g);
        continue;
      }
      assert.ok(t.includes(`${fmt(GUEST_TRIAL.startPoints)} pretend points`), g);
      assert.match(t, /three free tries on each of the six games/, g);
      assert.match(t, /pretend and never kept/, g);
    }
    // only a live round's stakes can be cancelled
    assert.match(text("chog-fight"), /Cancel every stake of your round and you get the try back/);
    assert.doesNotMatch(text("slot"), /try back/);
  });
});

describe("rules: the power boost (v0.6)", () => {
  it("is explained in both fights, with its numbers from BOOST, and never in the Derby", async () => {
    const { BOOST } = await import("@/games/arena/live/boost");
    const { LIVE } = await import("@/games/arena/live/schedule");
    for (const g of ["chog-fight", "moncock-fight"] as const) for (const back of [false, true]) {
      const step = rulesFor(g, LIVE.boostBackAt + (back ? 3_600_000 : -3_600_000)).steps.find((s) => s.title === "Power boost");
      assert.ok(step, `${g}: a power boost step`);
      const t = step.lines.join(" ");
      assert.ok(t.includes(`${Math.round(BOOST.potShare * 100)}% of everything staked`), t);
      assert.ok(t.includes(`${BOOST.closeBeforeEndMs / 1000} seconds before the end`), t);
      if (back) {
        assert.match(t, /you get every boost back in full/);
        assert.match(t, /3% with one boost and never more than 5%/);
        assert.match(t, /never changes who wins the fight/);
      } else assert.match(t, /never changes who wins or what any bet pays/);
    }
    assert.equal(rulesFor("molandak-race").steps.some((s) => /boost/i.test(s.title + s.lines.join(" "))), false);
  });
});
