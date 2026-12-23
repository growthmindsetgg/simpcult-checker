/**
 * How the commentary is pitched (commentary/config.ts COMMENTARY.intensity, the dealer in core.ts):
 * the normal run of a show is said steady, takeovers and big moves surge, the decisive seconds
 * peak, every moment is dealt a line written for its tier, and the lines are spread well over
 * many shows in all four booths (the Derby caller, Chog's fight night and ring walks, Moncock's
 * boxing booth).
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { fightScript, lineupFor, lineupForDerbyV4, raceScriptV4, type Lineup, type RaceScript } from "../engine";
import { COMMENTARY, fightCalls, raceCalls, walkoutCalls, type Call } from "../commentary";
import { dealer, heatOf, type Pools, type Tiers } from "../commentary/core";
import { RACE_LINES, RACE_TIERS } from "../commentary/raceLines";
import { FIGHT_LINES, FIGHT_TIERS } from "../commentary/fightLines";
import { BOXING_LINES, BOXING_TIERS } from "../commentary/boxingLines";
import { WALKOUT_LINES, WALKOUT_TIERS } from "../commentary/walkoutLines";
import { fightPlan, raceFrame } from "../ui/timeline";

const bytesOf = (s: string) => new Uint8Array(createHash("sha256").update(s).digest());
const hexOf = (s: string) => createHash("sha256").update(s).digest("hex");

type Booth = { name: string; lines: Pools; tiers: Tiers; table: Readonly<Record<string, unknown>> };
const BOOTHS: Booth[] = [
  { name: "race", lines: RACE_LINES, tiers: RACE_TIERS, table: COMMENTARY.intensity.race },
  { name: "fightNight", lines: FIGHT_LINES, tiers: FIGHT_TIERS, table: COMMENTARY.intensity.fightNight },
  { name: "boxing", lines: BOXING_LINES, tiers: BOXING_TIERS, table: COMMENTARY.intensity.boxing },
  { name: "walkout", lines: WALKOUT_LINES, tiers: WALKOUT_TIERS, table: COMMENTARY.intensity.walkout },
];

const N = 60;
const RACES: { s: RaceScript; lu: Lineup; calls: Call[] }[] = Array.from({ length: N }, (_, i) => {
  const lu = lineupForDerbyV4(hexOf(`commentary-lineup:${i}`));
  const n = lu.entrants.length;
  const s = raceScriptV4(bytesOf(`commentary-race:${i}`), i % n, n, lu.entrants.map((e) => e.style ?? "stalker"));
  return { s, lu, calls: raceCalls(s, lu, { pick: i % 4 === 0 ? (i + 1) % n : undefined }) };
});
const fightsOf = (game: "chog-fight" | "moncock-fight", tag: string) =>
  Array.from({ length: N }, (_, i) => {
    const lu = lineupFor(game, hexOf(`commentary-${tag}:${i}`));
    const s = fightScript(bytesOf(`commentary-${tag}-script:${i}`), i % 2);
    return { s, lu, calls: fightCalls(s, lu, { pick: i % 4 === 0 ? i % 2 : undefined }) };
  });
const CHOG = fightsOf("chog-fight", "fight");
const MONCOCK = fightsOf("moncock-fight", "moncock");
const WALKS = CHOG.map((f, i) => walkoutCalls(f.lu, { picks: i % 3 === 0 ? [0] : [], slot: i }));

const patterns = new Map<string, RegExp>();
const patternOf = (t: string): RegExp => {
  let re = patterns.get(t);
  if (!re) patterns.set(t, (re = new RegExp(`^${t.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{[A-Za-z]+\}/g, "(.+?)")}$`)));
  return re;
};
/** the template a line was dealt from (its pool's first that matches) */
// (the most literal one that matches: "Round {round}." matches "Round two. Off we go again." too)
const literal = (t: string) => t.replace(/\{[A-Za-z]+\}/g, "").length;
const templateOf = (c: Call, lines: Pools) => (lines[c.pool!] ?? []).filter((t) => patternOf(t).test(c.text)).sort((a, b) => literal(b) - literal(a))[0];
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const tiersOf = (calls: Call[], pools: readonly string[]) => calls.filter((c) => pools.includes(c.pool!)).map((c) => c.intensity);

describe("commentary tone: the tables and the lines", () => {
  it("gives every pool of every booth its own heat, and every table entry a pool", () => {
    for (const b of BOOTHS) {
      for (const pool of Object.keys(b.lines)) assert.ok(pool in b.table, `${b.name}: no heat for ${pool}`);
      for (const key of Object.keys(b.table)) assert.ok(key.split(":")[0] in b.lines, `${b.name}: heat for ${key}, a pool with no lines`);
      for (const [key, h] of Object.entries(b.table)) {
        const tiers = typeof h === "number" ? [h] : (h as number[]);
        assert.ok(tiers.length === 1 || tiers.length === 3, `${b.name} ${key}`);
        for (const t of tiers) assert.ok([0, 1, 2, 3].includes(t), `${b.name} ${key}: ${t}`);
      }
    }
    // facts the fight script doesn't have, and an ending it never has, get no pools
    for (const k of ["decision", "body", "rail"]) assert.ok(!(k in BOXING_LINES), `boxing ${k}`);
    assert.ok(!("form" in WALKOUT_LINES));
    // a missing context falls back to its pool, then its parent pool
    const race = COMMENTARY.intensity.race;
    assert.equal(heatOf(race, "lap:wide"), heatOf(race, "lap"));
    assert.equal(heatOf(race, "duel", 2), 3);
    assert.equal(heatOf(race, "duel", 0), 2);
  });

  it("knows the tier each line was written for, and peaks are written in beats", () => {
    for (const b of BOOTHS) {
      for (const [pool, ls] of Object.entries(b.lines)) {
        assert.ok(ls.length > 0, `${b.name} ${pool}: empty`);
        for (const t of ls) {
          const tier = b.tiers[pool]?.[t];
          assert.ok(tier !== undefined && [0, 1, 2, 3].includes(tier), `${b.name} ${pool}: "${t}" has no tier`);
          // a peak is said in beats (… ! ?): the build, the payoff; so is a surge, but in the boxing
          // booth and the ring walks, where a surge may be one clean sentence
          if (tier === 3 || (tier === 2 && (b.name === "race" || b.name === "fightNight"))) assert.ok(/[!?…]/.test(t), `${b.name} ${pool}: tier ${tier} "${t}" has no beat`);
        }
      }
    }
  });
});

describe("commentary tone: the dealer deals by tier", () => {
  const pools = { p: ["Calm one.", "Calm two.", "Calm three.", "Hot one!", "Hot two!", "Hot three!"], gap: ["Low.", "Mid!", "Other mid!", "Third mid!"], free: ["Swapped in."] };
  const tiers: Tiers = {
    p: { "Calm one.": 0, "Calm two.": 0, "Calm three.": 0, "Hot one!": 3, "Hot two!": 3, "Hot three!": 3 },
    gap: { "Low.": 0, "Mid!": 2, "Other mid!": 2, "Third mid!": 2 },
    free: {},
  };
  it("deals the moment's own tier first, then the nearest, and never refuses while a line fits", () => {
    for (let seed = 1; seed < 40; seed++) {
      const deal = dealer(pools, seed, tiers);
      // three hot lines: the first is hot; then fewer than minTierLines are left, so the calm join in
      assert.ok(deal("p", {}, Infinity, 3)!.endsWith("!"));
      const rest = [deal("p", {}, Infinity, 3), deal("p", {}, Infinity, 3), deal("p", {}, Infinity, 3), deal("p", {}, Infinity, 3), deal("p", {}, Infinity, 3)];
      assert.ok(rest.every((x) => x !== null), "ran dry with lines left");
      assert.equal(deal("p", {}, Infinity, 3), null, "a line twice in a show");
      // no tier 3 in "gap": the nearest (2) first
      assert.ok(dealer(pools, seed, tiers)("gap", {}, Infinity, 3)!.includes("id"));
      // a line with no tier (swapped in) counts as any tier
      assert.equal(dealer(pools, seed, tiers)("free", {}, Infinity, 0), "Swapped in.");
    }
    // the calm tier is dealt to a calm moment
    for (let seed = 1; seed < 40; seed++) assert.ok(dealer(pools, seed, tiers)("p", {}, Infinity, 0)!.endsWith("."));
  });

  it("deals nearly every real moment a line written for its own tier", () => {
    for (const [name, shows, b] of [
      ["race", RACES.map((r) => r.calls), BOOTHS[0]],
      ["fightNight", CHOG.map((f) => f.calls), BOOTHS[1]],
      ["boxing", MONCOCK.map((f) => f.calls), BOOTHS[2]],
      ["walkout", WALKS, BOOTHS[3]],
    ] as const) {
      let own = 0;
      let far = 0;
      let all = 0;
      for (const calls of shows) {
        for (const c of calls) {
          const t = templateOf(c, b.lines);
          assert.ok(t, `${name}: "${c.text}" is not a line of ${c.pool}`);
          const d = Math.abs(b.tiers[c.pool!][t!] - c.intensity);
          all++;
          if (d === 0) own++;
          if (d >= 2) far++;
        }
      }
      assert.ok(own / all >= 0.85, `${name}: only ${((100 * own) / all).toFixed(0)}% of lines at their moment's tier`);
      assert.ok(far / all <= 0.01, `${name}: ${far} lines two tiers off`);
    }
  });
});

describe("commentary tone: the Derby", () => {
  it("calls the running steady, takeovers hot, and the finish at its peak", () => {
    const all = RACES.flatMap((r) => r.calls);
    for (const t of tiersOf(all, ["order", "order.wide", "order.level", "order3", "order3.wide", "order3.level", "order2", "order2.wide", "order2.level"])) assert.equal(t, 0);
    for (const t of tiersOf(all, ["lead", "lead.fav", "lead.outsider", "duel", "move", "move.last", "surge", "surge.field", "bell", "turn", "straight"])) assert.ok(t >= 2, `a takeover at ${t}`);
    for (const t of tiersOf(all, ["lead.late", "surge.home", "photo", "result", "photoQuick", "line", "line.wide", "line.wire", "line.fromBack", "line.fav", "line.outsider", "nearLine.closing"])) assert.equal(t, 3);
    assert.ok(tiersOf(all, ["lead.late"]).length > 0 && tiersOf(all, ["order"]).length > 0);
    for (const [i, r] of RACES.entries()) {
      const res = r.calls.findIndex((c) => c.kind === "line" || c.kind === "result");
      assert.ok(res >= 0 && r.calls[res].intensity === 3, `race ${i}: the result at ${r.calls[res]?.intensity}`);
      // after the result, the decrescendo
      for (const c of r.calls.slice(res + 1)) assert.ok(c.intensity <= 2, `race ${i}: "${c.text}" at ${c.intensity} after the result`);
      // a lead change from the final turn is hotter than one in the first lap
      for (const c of r.calls.filter((x) => x.pool === "lead")) assert.ok(Math.max(...raceFrame(r.s, c.at).progress) < COMMENTARY.race.turnAt);
      assert.ok(new Set(r.calls.map((c) => c.intensity)).size >= 3, `race ${i}: ${r.calls.map((c) => c.intensity).join("")}`);
    }
    const tiers = all.map((c) => c.intensity);
    const share = (k: (t: number) => boolean) => tiers.filter(k).length / tiers.length;
    assert.ok(share((t) => t <= 1) >= 0.4, `steady and lifted: ${(share((t) => t <= 1) * 100).toFixed(0)}%`);
    assert.ok(share((t) => t === 3) <= 0.2, `peak: ${(share((t) => t === 3) * 100).toFixed(0)}%`);
  });
});

describe("commentary tone: the fights", () => {
  for (const [booth, fights] of [
    ["fightNight", CHOG],
    ["boxing", MONCOCK],
  ] as const) {
    it(`${booth}: the feel-out is steady, the big shots and takeovers surge, knockdowns and the knockout peak`, () => {
      const all = fights.flatMap((f) => f.calls);
      for (const t of tiersOf(all, ["land", "stats", "clinch", "feel", "feel.early", "feel.late", "block", "accuracy", "jab", "card", "card.level"])) assert.equal(t, 0);
      for (const t of tiersOf(all, ["slip", "whiff", "tenSecs", "taunt", "clinch.long", "replay", "control.still"])) assert.ok(t <= 1);
      for (const t of tiersOf(all, ["big", "hurt", "up", "count", "round.last"])) assert.equal(t, 2);
      for (const t of tiersOf(all, ["down", "down.again", "ko", "winner"])) assert.equal(t, 3);
      for (const t of tiersOf(all, ["combo"])) assert.ok(t >= 1 && t <= 2);
      assert.ok(tiersOf(all, ["combo"]).includes(2), `${booth}: no combination ever surges`);
      if (booth === "fightNight") for (const t of tiersOf(all, ["control"])) assert.equal(t, 2);
      else assert.ok(tiersOf(all, ["control"]).includes(2) && tiersOf(all, ["control"]).includes(1));
      const hot = mean(tiersOf(all, ["big", "combo", "control", "hurt", "down", "ko"]));
      const calm = mean(tiersOf(all, ["land", "stats", "feel", "clinch", "block", "slip"]));
      assert.ok(hot - calm >= 1.5, `${booth}: takeovers ${hot.toFixed(2)}, the run of play ${calm.toFixed(2)}`);
      for (const [i, f] of fights.entries()) {
        const t = f.calls.map((c) => c.intensity);
        assert.ok(new Set(t).size >= 3 && t.includes(3), `${booth} ${i}: ${t.join("")}`);
        assert.ok(t.filter((x) => x <= 1).length / t.length >= 0.3, `${booth} ${i}: ${t.join("")}`);
        const ko = f.calls.find((c) => c.kind === "ko")!;
        assert.ok(f.calls.filter((c) => c.at < ko.at).every((c) => c.intensity < 3 || c.kind === "down"), `${booth} ${i}: a peak before the KO that isn't a knockdown`);
      }
    });
  }

  it("the boxing booth is calmer than fight night, and the ring walks hype without peaking", () => {
    const m = (fs: typeof CHOG) => mean(fs.flatMap((f) => f.calls.map((c) => c.intensity)));
    assert.ok(m(MONCOCK) < m(CHOG), `boxing ${m(MONCOCK).toFixed(2)}, fight night ${m(CHOG).toFixed(2)}`);
    for (const w of WALKS) {
      assert.ok(w.every((c) => c.intensity <= 2));
      assert.ok(w.some((c) => c.intensity === 2));
    }
  });

  it("calls control as a takeover the first time, a step down when the same fighter is still in charge", () => {
    let still = 0;
    let again = 0;
    for (const [booth, fights] of [
      ["fightNight", CHOG],
      ["boxing", MONCOCK],
    ] as const) {
      for (const [i, f] of fights.entries()) {
        const p = fightPlan(f.s);
        const said = f.calls.filter((c) => c.kind === "control");
        said.forEach((c, k) => {
          const prev = k > 0 ? said[k - 1] : undefined;
          const same = prev !== undefined && prev.lane === c.lane;
          const where = `${booth} ${i}: "${c.text}" at ${c.at} after ${prev ? `"${prev.text}"` : "no control call"}`;
          // a knockdown by the one pressing, just before: the finish is near, so it's a takeover again
          const kd = p.events.some((e) => e.k === "strike" && e.down && e.by === c.lane && e.hit < c.at && e.hit > c.at - 22_000);
          if (booth === "fightNight") {
            if (c.pool === "control.still") {
              still++;
              assert.ok(same && c.intensity === 1, where);
            } else assert.ok(c.intensity === 2 && (!same || kd), where);
          } else {
            assert.equal(c.pool, "control");
            if (same) again++;
            const r = p.roundStart.filter((t) => t <= c.at).length - 1;
            const want = kd ? 2 : same ? 1 : r === p.roundStart.length - 1 ? 2 : 1;
            assert.equal(c.intensity, want, where);
          }
        });
      }
    }
    assert.ok(still > 0 && again > 0, `${still} control.still calls, ${again} repeat boxing control calls`);
  });
});

describe("commentary tone: variety", () => {
  for (const [name, shows, lines] of [
    ["race", RACES.slice(0, 50).map((r) => r.calls), RACE_LINES],
    ["fightNight", CHOG.slice(0, 50).map((f) => f.calls), FIGHT_LINES],
    ["boxing", MONCOCK.slice(0, 50).map((f) => f.calls), BOXING_LINES],
    ["walkout", WALKS.slice(0, 50), WALKOUT_LINES],
  ] as const) {
    it(`${name}: no line twice in a show, and every pool's lines spread over 50 shows`, () => {
      const uses = new Map<string, Map<string, number>>();
      const texts = new Map<string, number>();
      let total = 0;
      for (const calls of shows) {
        const t = calls.map((c) => c.text);
        assert.equal(new Set(t).size, t.length, `a line twice in a show: ${t.join(" | ")}`);
        for (const c of calls) {
          const tpl = templateOf(c, lines)!;
          const m = uses.get(c.pool!) ?? new Map<string, number>();
          m.set(tpl, (m.get(tpl) ?? 0) + 1);
          uses.set(c.pool!, m);
          texts.set(c.text, (texts.get(c.text) ?? 0) + 1);
          total++;
        }
      }
      for (const [pool, m] of uses) {
        const n = [...m.values()].reduce((a, b) => a + b, 0);
        if (n < 20) continue;
        const top = Math.max(...m.values());
        assert.ok(m.size >= Math.min(4, lines[pool].length), `${name} ${pool}: ${m.size} lines in ${n} uses`);
        assert.ok(top / n <= 0.4, `${name} ${pool}: one line is ${top} of ${n}`);
      }
      assert.ok(Math.max(...texts.values()) / total <= 0.05, `${name}: one line is ${Math.max(...texts.values())} of ${total}`);
    });
  }
});
