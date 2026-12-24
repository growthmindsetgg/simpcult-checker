import assert from "node:assert/strict";
import { createHash, createHmac, webcrypto } from "node:crypto";
import { describe, it } from "node:test";
import { ARENA_GAMES, DERBY_V4, DERBY_V4_ROSTER } from "../../config";
import { lineupFor, lineupForDerbyV4, multiplierFor, type Lineup } from "../../engine";
import { randomHex, scriptFor, sha256Hex, winnerFor } from "../../fair";
import { FIGHTERS, RUNNERS, RUN_STYLE_LABEL, styleClash, styleLabel } from "../../profiles";
import { FORM_WINDOW, formGuide, summarize, type FormGuide, type PastRound } from "../form";
import { LIVE_GAMES, derbyV4Slot, liveClientSeed, liveLineup, liveScriptVersion, slotInfo, type LiveGame } from "../schedule";

if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;

async function pastRounds(game: LiveGame, from: number, to: number) {
  const out: PastRound[] = [];
  for (let k = from; k < to; k++) {
    const seed = randomHex(32);
    const hash = await sha256Hex(seed);
    const lineup = lineupFor(game, hash);
    const winner = await winnerFor(game, lineup, seed, liveClientSeed(game, k), k);
    const script = await scriptFor(game, lineup, winner, seed, liveClientSeed(game, k), k);
    out.push(summarize(game, k, slotInfo(game, k).lockAt, lineup, winner, script));
  }
  return out;
}

/** live rounds the way core.ts derives them (era-correct lineup and script), from a fixed test secret */
const seedOf = (game: LiveGame, slot: number) => createHmac("sha256", "form-test-secret").update(`${game}:${slot}`).digest("hex");
type Live = { slot: number; lineup: Lineup; past: PastRound };
async function liveRounds(game: LiveGame, from: number, to: number): Promise<Live[]> {
  const out: Live[] = [];
  for (let k = from; k < to; k++) {
    const seed = seedOf(game, k);
    const hash = await sha256Hex(seed);
    const lineup = liveLineup(game, k, hash);
    const cs = liveClientSeed(game, k);
    const winner = await winnerFor(game, lineup, seed, cs, k);
    const script = (await scriptFor(game, lineup, winner, seed, cs, k, liveScriptVersion(game, k))) as Parameters<typeof summarize>[5];
    out.push({ slot: k, lineup, past: summarize(game, k, slotInfo(game, k).lockAt, lineup, winner, script) });
  }
  return out;
}

/** a v4 lineup of exactly `n` runners (searched, so it follows the engine's field odds) */
function v4Lineup(n: number): Lineup {
  for (let i = 0; i < 20_000; i++) {
    const l = lineupForDerbyV4(createHash("sha256").update(`form-v4-${n}-${i}`).digest("hex"));
    if (l.entrants.length === n) return l;
  }
  throw new Error(`no v4 lineup of ${n}`);
}

/** every number in the guide is finite (a NaN would serialize as null and read as "no data") */
function finite(x: unknown, path = "guide"): void {
  if (typeof x === "number") assert.ok(Number.isFinite(x), `${path} is ${x}`);
  else if (Array.isArray(x)) x.forEach((v, i) => finite(v, `${path}[${i}]`));
  else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) finite(v, `${path}.${k}`);
}

const BANNED = /\b(bots?|ai|cpu|computer)\b/i;
const EMOJI = /\p{Extended_Pictographic}/u;
const texts = (g: FormGuide) => [...(g.matchup ? [g.matchup.decides, ...g.matchup.notes.map((n) => n.text)] : []), ...(g.preview ? [g.preview.fieldNote, g.preview.draw, g.preview.favourite.text, g.preview.pace?.text ?? "", ...g.preview.notes.map((n) => n.text)] : [])];

describe("form guide", () => {
  for (const game of LIVE_GAMES) {
    it(`${game}: reads only earlier rounds, and its numbers add up`, async () => {
      const slot = 400;
      const past = await pastRounds(game, slot - FORM_WINDOW - 5, slot + 3); // includes later rounds: must be ignored
      const lineup = lineupFor(game, randomHex(32));
      const g = formGuide(game, slot, slotInfo(game, slot).lockAt, lineup, past);
      assert.equal(g.window.rounds, FORM_WINDOW);
      assert.equal(g.entries.length, lineup.entrants.length);
      const chance = g.entries.reduce((a, e) => a + e.chance, 0);
      assert.ok(Math.abs(chance - 1) < 1e-9, "chances sum to 1");
      const used = past.filter((p) => p.slot < slot && p.slot >= slot - FORM_WINDOW);
      for (const e of g.entries) {
        const mine = used.filter((p) => p.ids.includes(e.id));
        assert.equal(e.starts, mine.length);
        assert.equal(e.wins, mine.filter((p) => p.ids[p.winner] === e.id).length);
        assert.ok(e.last.length <= 6 && e.last.every((r) => r.slot < slot));
        if (e.rest.roundsOff !== null) assert.equal(e.rest.roundsOff, slot - mine.sort((a, b) => b.slot - a.slot)[0].slot - 1);
        assert.ok(e.condition > 0.6 && e.condition < 1.4);
      }
      if (game !== "molandak-race") assert.ok(g.h2h && g.h2h.wins[0] + g.h2h.wins[1] === g.h2h.meetings);
      finite(g);
      for (const t of texts(g)) assert.ok(!BANNED.test(t) && !EMOJI.test(t), t);
    });
  }
});

/* ── Moncock Fight: exactly as before ─────────────────────────────────────────────────────── */

/** a hand-built Moncock history (no engine scripts, so another change to the fight show can't move the pin) */
function moncockHistory(): PastRound[] {
  const ids = ARENA_GAMES["moncock-fight"].roster.map((c) => c.id);
  const kinds = ["jab", "hook", "kick", "slam"] as const;
  const stories = ["domination", "comeback", "seesaw", "slugfest"];
  const rows: PastRound[] = [];
  for (let k = 0; k < 60; k++) {
    const a = ids[(k * 3) % ids.length];
    const b = ids[(k * 5 + 1) % ids.length] === a ? ids[(k * 5 + 2) % ids.length] : ids[(k * 5 + 1) % ids.length];
    const winner = (k * 7) % 3 === 0 ? 1 : 0;
    const ca = 0.3 + ((k * 13) % 40) / 100;
    rows.push({
      slot: 100 + k,
      at: 1_000_000 + k * 300_000,
      ids: [a, b],
      winner,
      chance: [ca, 1 - ca],
      place: winner === 0 ? [1, 2] : [2, 1],
      fight: {
        landed: [10 + (k % 5), 8 + (k % 7)],
        thrown: [30 + (k % 4), 28 + (k % 6)],
        dmg: [60 + (k % 40), 50 + ((k * 3) % 50)],
        downs: [k % 3, (k + 1) % 2],
        finish: k % 9 === 0 ? null : kinds[k % 4],
        story: stories[k % 4],
      },
    });
  }
  return rows;
}

describe("form guide: Moncock Fight is unchanged", () => {
  it("is byte-identical to the guide before the richer Chog/Derby guide (pinned on fixed inputs)", () => {
    // sha256 of JSON.stringify(guide), computed with form.ts as it was before the change
    const PIN: [number, string, string][] = [
      [160, "ab".repeat(32), "c03a51ff16554c313a2ad8593d3ef762fbada648b208fa7c4591e8dbc30c744f"],
      [150, "0f".repeat(32), "1dad8a8a36a4664ff143e1fced4fb4b48b83c968e2e86eb6269f3de5920c5491"],
      [130, "c3".repeat(32), "10021d13af087bcb850595d390275596bac1e5ff20a3404a2619794268dcff7f"],
    ];
    for (const [slot, hash, pin] of PIN) {
      const g = formGuide("moncock-fight", slot, 1_000_000 + (slot - 100) * 300_000, lineupFor("moncock-fight", hash), moncockHistory());
      assert.equal(createHash("sha256").update(JSON.stringify(g)).digest("hex"), pin, `slot ${slot}`);
    }
  });

  it("gets none of the new keys on real rounds", async () => {
    const rows = await liveRounds("moncock-fight", 300, 360);
    const g = formGuide("moncock-fight", 360, slotInfo("moncock-fight", 360).lockAt, rows[rows.length - 1].lineup, rows.map((r) => r.past));
    assert.deepEqual(Object.keys(g), ["game", "slot", "window", "entries", "h2h"]);
    for (const e of g.entries) {
      assert.deepEqual(Object.keys(e), ["id", "name", "chance", "multiplier", "rating", "condition", "starts", "wins", "placed", "last", "streak", "upsets", "rest", "fight"]);
      for (const r of e.last) for (const k of Object.keys(r)) assert.ok(["slot", "ago", "place", "of", "chance", "vs", "how"].includes(k), k);
    }
  });
});

/* ── key rates on constructed histories ───────────────────────────────────────────────────── */

const entrant = (id: string, weight: number, total: number, extra: Partial<Lineup["entrants"][number]> = {}) => {
  const c = [...ARENA_GAMES["chog-fight"].roster, ...DERBY_V4_ROSTER].find((x) => x.id === id)!;
  return { id, name: c.name, colors: c.colors, weight, multiplier: multiplierFor(weight, total), ...extra };
};
const near = (a: number | null | undefined, b: number, eps = 0.0011) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} ≉ ${b}`);

describe("form guide: Chog key rates", () => {
  const X = "chog-brick";
  const Y = "chog-zen";
  const Z = "chog-velvet";
  const fight = (landed: number[], thrown: number[], dmg: number[], downs: number[], finish: "slam" | "hook" | "kick", story: string, rounds: { dmg: number[]; downs: number[] }[]) => ({ landed, thrown, dmg, downs, finish, story, rounds });
  const rows: PastRound[] = [
    {
      slot: 10, at: 0, ids: [X, Y], winner: 0, chance: [0.7, 0.3], place: [1, 2],
      fight: fight([12, 8], [30, 25], [100, 60], [1, 0], "slam", "domination", [{ dmg: [30, 20], downs: [0, 0] }, { dmg: [30, 20], downs: [1, 0] }, { dmg: [40, 20], downs: [0, 0] }]),
    },
    {
      slot: 11, at: 300_000, ids: [Y, X], winner: 0, chance: [0.35, 0.65], place: [1, 2],
      fight: fight([10, 9], [20, 30], [100, 70], [1, 1], "hook", "comeback", [{ dmg: [10, 40], downs: [0, 1] }, { dmg: [40, 20], downs: [1, 0] }, { dmg: [50, 10], downs: [0, 0] }]),
    },
    {
      slot: 12, at: 600_000, ids: [X, Z], winner: 0, chance: [0.6, 0.4], place: [1, 2],
      fight: fight([3, 7], [20, 20], [100, 40], [2, 0], "kick", "slugfest", [{ dmg: [20, 10], downs: [0, 0] }, { dmg: [20, 20], downs: [0, 0] }, { dmg: [60, 10], downs: [2, 0] }]),
    },
  ];
  const lineup: Lineup = { game: "chog-fight", total: 1000, entrants: [entrant(X, 600, 1000), entrant(Y, 400, 1000)] };
  const g = formGuide("chog-fight", 13, 900_000, lineup, rows);
  const [x, y] = g.entries;

  it("win rate, consistency, record as favourite and outsider", () => {
    near(x.rates!.win, 2 / 3);
    // landed 12, 9, 3: average 8, so 12 and 9 reach 85% of it, 3 doesn't
    near(x.rates!.consistency, 2 / 3);
    assert.deepEqual(x.rates!.asFav, { starts: 3, wins: 2 });
    assert.deepEqual(x.rates!.asDog, { starts: 0, wins: 0 });
    assert.equal(x.rates!.upsetsSuffered, 1);
    assert.equal(y.rates!.consistency, null, "fewer than 3 fights");
    assert.deepEqual(y.rates!.asDog, { starts: 2, wins: 1 });
    assert.equal(y.upsets, 1);
  });

  it("output, power, knockdowns, timing and chin", () => {
    const f = x.fighter!;
    near(f.landed!, 8);
    near(f.thrown!, 80 / 3);
    near(f.power!, 270 / 24);
    near(f.kdPerFight!, 4 / 3);
    near(f.dropRate!, 1);
    near(f.droppedRate!, 1 / 3);
    near(f.firstKdRound!, 2); // rounds 2, 1 and 3
    assert.deepEqual(f.byRound, [0.333, 0.259, 0.407]); // 90, 70, 110 of 270
    assert.deepEqual(f.won, { domination: 1, slugfest: 1 });
    assert.deepEqual(f.lost, { comeback: 1 });
    assert.equal(f.offTheCanvas, 0);
    assert.equal(y.fighter!.offTheCanvas, 1, "Zen was dropped in round 1 and won");
    assert.equal(y.last[0].story, "comeback");
    assert.equal(g.h2h!.meetings, 2);
  });

  it("the matchup: what decides it is the odds, in words; the notes come from history and styles", () => {
    const m = g.matchup!;
    assert.match(m.decides, /Brick/);
    assert.match(m.decides, /60%/);
    assert.match(m.decides, /40 times in 100/);
    assert.match(m.decides, /rating × condition/);
    const k = m.notes.map((n) => n.k);
    for (const want of ["styles", "output", "power", "chin"]) assert.ok(k.includes(want), `${want} in ${k}`);
    assert.equal(m.notes.find((n) => n.k === "styles")!.text, styleClash(X, Y));
  });
});

describe("form guide: Derby key rates and race preview", () => {
  const [A, B, C, D, E] = ["dak-bolt", "dak-cinder", "dak-moss", "dak-wren", "dak-nova"];
  const rows: PastRound[] = [
    { slot: 20, at: 0, ids: [A, B, C], winner: 0, chance: [0.5, 0.3, 0.2], place: [1, 3, 2], early: [1, 3, 2] },
    { slot: 21, at: 300_000, ids: [B, A, C, D, E], winner: 0, chance: [0.2, 0.4, 0.2, 0.1, 0.1], place: [1, 2, 3, 4, 5], early: [5, 1, 2, 3, 4], photo: true },
    {
      slot: 22, at: 600_000, ids: [A, B, C, D, "dak-sable", "dak-talon", "dak-dusk", "dak-ember"], winner: 1,
      chance: [0.3, 0.2, 0.15, 0.1, 0.0625, 0.0625, 0.0625, 0.0625], place: [8, 1, 2, 3, 4, 5, 6, 7], early: [1, 8, 2, 3, 4, 5, 6, 7],
    },
  ];
  // today: Bolt (front), Cinder (closer), Moss (stalker), with chances ∝ (rating × condition)^3
  const forms = [1.1, 1.2, 0.9];
  const ids = [A, B, C];
  const pw = ids.map((id, i) => DERBY_V4_ROSTER.find((c) => c.id === id)!.rating * forms[i]);
  const raw = pw.map((p) => (p / Math.max(...pw)) ** 3);
  const weights = raw.map((r) => Math.round((r / raw.reduce((a, b) => a + b, 0)) * 10_000));
  const total = weights.reduce((a, b) => a + b, 0);
  const lineup: Lineup = {
    game: "molandak-race",
    total,
    entrants: ids.map((id, i) => entrant(id, weights[i], total, { form: forms[i], style: DERBY_V4_ROSTER.find((c) => c.id === id)!.style })),
  };
  const g = formGuide("molandak-race", 23, 900_000, lineup, rows);
  const [a, b] = g.entries;

  it("v4 entrants: condition is their form, rating from the v4 stable, style from the lineup", () => {
    assert.equal(a.condition, 1.1);
    assert.equal(b.rating, 79);
    assert.equal(a.runner!.style, "front");
    assert.equal(b.runner!.style, "closer");
  });

  it("win rate, consistency, top 3, rivals beaten, early speed, late kick, field sizes, photos", () => {
    near(a.rates!.win, 1 / 3);
    // finishing positions scaled to the field: 0, 0.25, 1 → spread 0.425 → 1 − 0.425 / 0.5
    near(a.rates!.consistency, 0.15);
    assert.deepEqual(a.rates!.asFav, { starts: 3, wins: 1 });
    assert.equal(a.rates!.upsetsSuffered, 2);
    assert.deepEqual(a.runner!.top3, { starts: 2, placed: 1 });
    near(a.runner!.beat, 7 / 12);
    near(a.runner!.early, 1);
    near(a.runner!.gained, -8 / 3);
    assert.equal(a.runner!.fromBehind, 0);
    assert.deepEqual(a.runner!.bySize, { small: { starts: 1, wins: 1 }, mid: { starts: 1, wins: 0 }, big: { starts: 1, wins: 0 } });
    assert.deepEqual(a.runner!.photos, { won: 0, lost: 1 });
    assert.deepEqual(
      a.last.map((r) => [r.place, r.of, r.early, r.photo]),
      [
        [8, 8, 1, undefined],
        [2, 5, 1, true],
        [1, 3, 1, undefined],
      ],
    );
    assert.equal(b.runner!.fromBehind, 2);
    assert.deepEqual(b.runner!.photos, { won: 1, lost: 0 });
    near(b.runner!.gained, 11 / 3);
    assert.deepEqual(b.rates!.asDog, { starts: 1, wins: 0 }, "an even share (1 in 5) isn't an outsider");
    assert.equal(b.streak, 2);
  });

  it("the preview: field, pace from today's styles, the favourite's grip, the class factor, notes", () => {
    const p = g.preview!;
    assert.equal(p.field, 3);
    assert.match(p.fieldNote, /Three runners/);
    assert.deepEqual([p.pace!.front, p.pace!.stalker, p.pace!.closer], [[0], [2], [1]]);
    assert.equal(p.pace!.scenario, "lone");
    assert.match(p.pace!.text, /Lone speed: Bolt/);
    assert.equal(p.favourite.i, 1);
    assert.equal(p.favourite.grip, "odds-on");
    assert.match(p.favourite.text, /Cinder is odds-on/);
    near(p.k, 3, 0.05);
    const notes = Object.fromEntries(p.notes.map((n) => [n.k, n.text]));
    assert.match(notes.early, /^Bolt/);
    assert.match(notes.kick, /^Cinder has made up 3\.7 places/);
    assert.match(notes.form, /Cinder \(won 2 straight\)/);
    assert.match(notes.trip, /Bolt likes a small field/);
  });

  it("a v3 lineup (no styles) gets no pace and no class factor, and says nothing it can't know", () => {
    const v3 = lineupFor("molandak-race", "12".repeat(32));
    const g3 = formGuide("molandak-race", 23, 900_000, v3, rows);
    assert.equal(g3.preview!.pace, null);
    assert.equal(g3.preview!.k, null);
    assert.ok(g3.entries.every((e) => e.runner!.style === null));
    assert.ok(!g3.preview!.notes.some((n) => n.k === "trip"));
  });
});

/* ── v4 lineups, the cutover, and fairness ────────────────────────────────────────────────── */

describe("form guide: Derby v4", () => {
  for (const n of [2, 10]) {
    it(`a ${n}-runner v4 lineup gets a complete guide`, async () => {
      const slot = derbyV4Slot + 60;
      const rows = await liveRounds("molandak-race", slot - FORM_WINDOW, slot);
      const lineup = v4Lineup(n);
      const g = formGuide("molandak-race", slot, slotInfo("molandak-race", slot).lockAt, lineup, rows.map((r) => r.past));
      assert.equal(g.entries.length, n);
      g.entries.forEach((e, i) => {
        const x = lineup.entrants[i];
        assert.equal(e.condition, x.form);
        assert.equal(e.rating, DERBY_V4_ROSTER.find((c) => c.id === e.id)!.rating);
        assert.equal(e.runner!.style, x.style);
        assert.ok(e.rates && e.runner && e.race);
        assert.ok(RUNNERS[e.id], `${e.id} has a profile`);
      });
      const p = g.preview!;
      assert.equal(p.field, n);
      assert.equal(p.pace!.front.length + p.pace!.stalker.length + p.pace!.closer.length, n);
      const top = Math.max(...g.entries.map((e) => e.chance));
      assert.equal(g.entries[p.favourite.i].chance, top);
      assert.ok(p.favourite.chance >= (n === 2 ? 0.5 : 0.39), `the v4 favourite is ${p.favourite.chance}`);
      assert.ok(p.k !== null && p.k > 0);
      assert.ok(p.fieldNote && p.draw && p.favourite.text && p.pace!.text);
      finite(g);
      for (const t of texts(g)) assert.ok(!BANNED.test(t) && !EMOJI.test(t), t);
    });
  }

  it("the class factor k is read back right from real v4 fields (floored outsiders left out)", () => {
    let checked = 0;
    for (let i = 0; i < 400; i++) {
      const lineup = lineupForDerbyV4(createHash("sha256").update(`form-k-${i}`).digest("hex"));
      const g = formGuide("molandak-race", 10, 0, lineup, []);
      const k = g.preview!.k!;
      const f = g.preview!.favourite.i;
      const pw = g.entries.map((e) => e.rating * e.condition);
      g.entries.forEach((e, j) => {
        if (j === f || e.chance <= DERBY_V4.minChance * 1.03 || pw[j] === pw[f]) return;
        // weight ratio = power ratio ^ k, up to integer weights and k's two decimals
        const want = Math.log(lineup.entrants[j].weight / lineup.entrants[f].weight);
        assert.ok(Math.abs(want - k * Math.log(pw[j] / pw[f])) < 0.03, `field ${i} runner ${j}: k ${k}`);
        checked++;
      });
    }
    assert.ok(checked > 500, `${checked} runners checked`);
  });

  it("the first v4 round reads a v3 history (newcomers have no starts: nulls, not NaN), and a few rounds on it mixes both", async () => {
    const rows = await liveRounds("molandak-race", derbyV4Slot - FORM_WINDOW, derbyV4Slot + 6);
    for (const slot of [derbyV4Slot, derbyV4Slot + 6]) {
      const own = rows.find((r) => r.slot === slot) ?? (await liveRounds("molandak-race", slot, slot + 1))[0];
      assert.ok(own.lineup.entrants.every((e) => typeof e.form === "number" && e.style), "a v4 lineup");
      const g = formGuide("molandak-race", slot, slotInfo("molandak-race", slot).lockAt, own.lineup, rows.map((r) => r.past));
      finite(g);
      for (const e of g.entries) {
        if (e.starts) continue;
        assert.equal(e.rates!.win, null);
        assert.equal(e.rates!.consistency, null);
        assert.equal(e.runner!.beat, null);
        assert.equal(e.runner!.early, null);
        assert.equal(e.runner!.gained, null);
      }
      if (g.entries.some((e) => !e.starts)) assert.ok(g.preview!.notes.some((n) => n.k === "new"));
    }
  });
});

describe("form guide: a round's guide never reads its own round or a later one", () => {
  for (const game of ["chog-fight", "molandak-race"] as const) {
    it(`${game}: changing or adding rows at and after the slot changes nothing`, async () => {
      const base = game === "molandak-race" ? derbyV4Slot + 20 : 500;
      const rounds = await liveRounds(game, base - FORM_WINDOW - 4, base + 30);
      const all = rounds.map((r) => r.past);
      for (let slot = base; slot < base + 24; slot += 3) {
        const own = rounds.find((r) => r.slot === slot)!;
        const bell = slotInfo(game, slot).lockAt;
        const clean = formGuide(game, slot, bell, own.lineup, all.filter((p) => p.slot < slot));
        assert.deepEqual(formGuide(game, slot, bell, own.lineup, all), clean, `slot ${slot}: later rounds leaked`);
        // the round itself, and every later one, with a different winner
        const flipped = all.map((p) => {
          if (p.slot < slot) return p;
          const w = (p.winner + 1) % p.ids.length;
          const place = p.place.map((x, i) => (i === w ? 1 : i === p.winner ? p.place[w] : x));
          return { ...p, winner: w, place, chance: [...p.chance].reverse() };
        });
        assert.deepEqual(formGuide(game, slot, bell, own.lineup, flipped), clean, `slot ${slot}: its own result leaked`);
      }
    });
  }
});

/* ── profiles ─────────────────────────────────────────────────────────────────────────────── */

describe("profiles", () => {
  const words = (s: string, min = 8) => assert.ok(s.trim().length >= min && !BANNED.test(s) && !EMOJI.test(s), s);

  it("every Chog fighter has a full profile, and no profile is orphaned", () => {
    const roster = ARENA_GAMES["chog-fight"].roster;
    for (const c of roster) {
      const p = FIGHTERS[c.id];
      assert.ok(p, `${c.id} has a profile`);
      assert.equal(p.id, c.id);
      assert.equal(p.strengths.length, 2);
      assert.ok(p.weaknesses.length >= 1 && p.weaknesses.length <= 2);
      words(p.nickname, 3);
      for (const s of [p.type, ...p.strengths, ...p.weaknesses, p.blurb]) words(s);
      assert.match(p.blurb, new RegExp(c.name.split(" ")[0]), `${c.id}'s blurb names it`);
      assert.equal(styleLabel(c.id), p.style);
    }
    assert.deepEqual(Object.keys(FIGHTERS).sort(), roster.map((c) => c.id).sort());
    for (const a of roster) for (const b of roster) if (a !== b) assert.ok(styleClash(a.id, b.id));
  });

  it("every Derby v4 runner has a profile that keeps the roster's running style", () => {
    for (const c of DERBY_V4_ROSTER) {
      const p = RUNNERS[c.id];
      assert.ok(p, `${c.id} has a profile`);
      assert.equal(p.style, c.style, `${c.id}: profile style matches DERBY_V4_ROSTER`);
      assert.ok(["small", "big", "any"].includes(p.trip));
      for (const s of [p.races, p.tripNote, p.quirk, p.blurb]) words(s);
      assert.match(p.blurb, new RegExp(c.name), `${c.id}'s blurb names it`);
      assert.equal(styleLabel(c.id, c.style), RUN_STYLE_LABEL[c.style!]);
    }
    assert.deepEqual(Object.keys(RUNNERS).sort(), DERBY_V4_ROSTER.map((c) => c.id).sort());
  });
});
