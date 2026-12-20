"use client";

/**
 * The form guide in a live room: a short line on every contestant card (record, rest) and, on
 * demand, the full guide: what sets the odds (rating × this round's condition) and each one's
 * history in the game's recent rounds. Data: /api/games/arena/live/form (computed from revealed
 * rounds only).
 *  - Chog Fight: a fight-week card: profiles, what decides it, key rates, recent fights, the matchup.
 *    From Chog v6 each fighter's specialty is on the bill and in its own block before the rest
 *    (what it means, and how its wins come), and on the contestant card line (cardLine's `spec`).
 *  - the Derby: a race preview (field, pace, draw, the favourite's grip) over a form table whose
 *    rows open into a runner card.
 *  - Moncock Fight: the original tale of the tape, unchanged.
 * Profiles (../profiles.ts) are character; only rating × condition sets a chance.
 */
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { DERBY_V4 } from "../config";
import type { Lineup } from "../engine";
import type { FormEntry, FormGuide, FormResult, RacePreview, RestState, SpecialtyNote } from "../live/form";
import type { LiveGame } from "../live/schedule";
import { RUN_STYLE_LABEL, fighterProfile, runnerProfile, type FighterProfile } from "../profiles";
import f from "./form.module.css";

const cache = new Map<string, FormGuide>();

/** the guide for one round, fetched once per round (the CDN shares it between everyone) */
export function useFormGuide(game: LiveGame, slot: number | null) {
  const key = slot === null ? null : `${game}:${slot}`;
  const [state, setState] = useState<{ key: string | null; guide: FormGuide | null; failed: boolean }>({ key: null, guide: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key || slot === null) return;
    const hit = cache.get(key);
    if (hit) {
      void Promise.resolve().then(() => setState({ key, guide: hit, failed: false }));
      return;
    }
    let off = false;
    const ctl = new AbortController();
    void (async () => {
      // a just-opened round can be a moment ahead of the server's clock: try again shortly
      for (let i = 0; i < 4 && !off; i++) {
        try {
          const r = await fetch(`/api/games/arena/live/form?game=${game}&slot=${slot}`, { signal: ctl.signal });
          if (r.ok) {
            const g = (await r.json()) as FormGuide;
            cache.set(key, g);
            if (cache.size > 12) cache.delete(cache.keys().next().value!);
            if (!off) setState({ key, guide: g, failed: false });
            return;
          }
        } catch {
          if (off) return;
        }
        await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
      }
      if (!off) setState({ key, guide: null, failed: true });
    })();
    return () => {
      off = true;
      ctl.abort();
    };
  }, [game, slot, key, attempt]);
  const mine = state.key === key ? state : { guide: null, failed: false };
  return { guide: mine.guide, failed: mine.failed, retry: () => setAttempt((a) => a + 1) };
}

export const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
/** a change as a whole percent, the same rounding everywhere (no "−0%") */
const signed = (x: number) => {
  const n = Math.round(Math.abs(x) * 100);
  return n === 0 ? "0%" : `${x > 0 ? "+" : "−"}${n}%`;
};

/** this round's condition in words: weight ÷ (rating × 10) */
export function conditionWord(c: number) {
  return c >= 1.15 ? "sharp" : c >= 1.05 ? "good" : c > 0.95 ? "steady" : c > 0.85 ? "flat" : "off colour";
}
export const conditionText = (c: number) => {
  const r = Math.round(c * 1000) / 1000;
  return `${signed(r - 1)} ${conditionWord(r)}`;
};

export function ago(ms: number | null) {
  if (ms === null) return "—";
  const m = Math.max(1, Math.round(ms / 60_000));
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return `${h} h${m % 60 ? ` ${m % 60} min` : ""} ago`;
}

const REST: Record<RestState, string> = { fresh: "fresh", rested: "rested", "back-to-back": "back-to-back" };

export function restText(e: FormEntry, unit: string) {
  if (e.rest.roundsOff === null) return `fresh · no ${unit} in the last 4 h`;
  if (e.rest.roundsOff === 0) return `back-to-back · ${unit === "fight" ? "fought" : "raced"} the last round, ${ago(e.rest.lastAgo)}`;
  return `${REST[e.rest.state]} · last ${unit} ${ago(e.rest.lastAgo)}, ${e.rest.roundsOff} round${e.rest.roundsOff === 1 ? "" : "s"} off`;
}

function record(e: FormEntry, race: boolean) {
  if (!e.starts) return "no starts";
  return race ? `${e.wins} win${e.wins === 1 ? "" : "s"} from ${e.starts}` : `${e.wins}–${e.starts - e.wins}`;
}

function streakText(e: FormEntry, race: boolean) {
  if (!e.starts) return "—";
  if (e.streak > 0) return e.streak === 1 ? "won last time" : `won ${e.streak} in a row`;
  const n = -e.streak;
  return race ? `${n} run${n === 1 ? "" : "s"} without a win` : n === 1 ? "lost last time" : `lost ${n} in a row`;
}

const ord = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

/**
 * one line for a contestant card: record and rest; a Chog v6 fighter's specialty too (`spec`, e.g.
 * "Wrestler · takedowns and pins", and `specLine`, what it means: show it with the record)
 */
export function cardLine(e: FormEntry | undefined, race: boolean) {
  if (!e) return null;
  const rec = !e.starts ? "new" : race ? `${e.wins}/${e.starts} wins` : `${e.wins}–${e.starts - e.wins}`;
  const spec = e.specialty ? { spec: `${e.specialty.label} · ${e.specialty.short}`, specLine: e.specialty.line } : {};
  return { rec, rest: REST[e.rest.state] as string, state: e.rest.state, ...spec };
}

/** the profile's style says the same as the specialty ("brawler" and "Brawler"): show it once */
const sameWord = (a: string, b: string | undefined) => !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Chog v6: a fighter's specialty in full: the label, what it means, and how its wins come (a bar of KO · pin · decision) */
function Specialty({ e, s, c }: { e: FormEntry; s: SpecialtyNote; c?: string }) {
  const parts = [
    { k: "ko", label: "KO", v: s.wins.ko },
    { k: "pin", label: "pin", v: s.wins.pin },
    { k: "decision", label: "decision", v: s.wins.decision },
  ] as const;
  return (
    <div className={f.specCard} style={{ ["--c" as string]: c }}>
      <div className={f.specHead}>
        <span className={f.specName}>{e.name}</span>
        <strong className={f.specLabel}>{s.label}</strong>
      </div>
      <p className={f.specLine}>{s.line}</p>
      <div className={f.specBar} role="img" aria-label={`when ${e.name} wins: KO ${s.wins.ko}%, pin ${s.wins.pin}%, decision ${s.wins.decision}%`}>
        {parts.map((p) => (
          <i key={p.k} data-k={p.k} style={{ width: `${p.v}%` }} />
        ))}
      </div>
      <div className={f.specWins}>
        <span>when it wins:</span>
        {parts.map((p) => (
          <span key={p.k} data-k={p.k}>
            <b>{p.v}%</b> {p.label}
          </span>
        ))}
      </div>
    </div>
  );
}

function Chips({ e, race }: { e: FormEntry; race: boolean }) {
  if (!e.last.length) return <span className={f.dim}>no recent starts</span>;
  return (
    <span className={f.chips}>
      {e.last.map((r) => {
        const won = r.place === 1;
        const label = race
          ? `${ord(r.place)} of ${r.of}, ${ago(r.ago)} (${pct(r.chance)} chance going in)`
          : `${won ? "beat" : "lost to"} ${r.vs}${r.how ? ` · ${r.how}` : ""}, ${ago(r.ago)} (${pct(r.chance)} chance going in)`;
        return (
          <span key={r.slot} className={f.chip} data-won={won ? "1" : undefined} data-place={race ? Math.min(r.place, 4) : undefined} title={label} aria-label={label}>
            {race ? r.place : won ? "W" : "L"}
          </span>
        );
      })}
    </span>
  );
}

function FootNote({ guide, unit }: { guide: FormGuide; unit: string }) {
  return (
    <p className={f.note}>
      The odds come from two things only: each one&apos;s rating × its condition this round, fixed when the round opened (check it under Fairness). The history
      is this game&apos;s last {guide.window.rounds} {unit}s (about {Math.round((guide.window.rounds * 5) / 6) / 10} hours): real results, but they don&apos;t move the
      odds. Every pick returns 96.5% over time.
    </p>
  );
}

/** fights: the tale of the tape */
function Tape({ guide, lineup }: { guide: FormGuide; lineup: Lineup }) {
  const [a, b] = guide.entries;
  if (!a || !b) return null;
  const better = (x: number | null, y: number | null, hi = true): [boolean, boolean] =>
    x === null || y === null || x === y ? [false, false] : hi ? [x > y, y > x] : [x < y, y < x];
  const rows: { label: string; v: [ReactNode, ReactNode]; win?: [boolean, boolean]; group?: string }[] = [
    { group: "what sets the odds", label: "win chance", v: [pct(a.chance), pct(b.chance)], win: better(a.chance, b.chance) },
    { label: "pays", v: [`×${a.multiplier.toFixed(2)}`, `×${b.multiplier.toFixed(2)}`] },
    { label: "rating", v: [a.rating, b.rating], win: better(a.rating, b.rating) },
    { label: "condition this round", v: [conditionText(a.condition), conditionText(b.condition)], win: better(a.condition, b.condition) },
    { group: `history · last ${guide.window.rounds} fights`, label: "record", v: [record(a, false), record(b, false)], win: better(a.starts ? a.wins / a.starts : null, b.starts ? b.wins / b.starts : null) },
    { label: "last 6 (newest first)", v: [<Chips key="a" e={a} race={false} />, <Chips key="b" e={b} race={false} />] },
    { label: "streak", v: [streakText(a, false), streakText(b, false)] },
    { label: "rest", v: [restText(a, "fight"), restText(b, "fight")] },
    { label: "knockdowns scored · taken", v: [a.fight ? `${a.fight.kdFor} · ${a.fight.kdAgainst}` : "—", b.fight ? `${b.fight.kdFor} · ${b.fight.kdAgainst}` : "—"] },
    {
      label: "punches landed",
      v: [a.fight?.accuracy == null ? "—" : pct(a.fight.accuracy), b.fight?.accuracy == null ? "—" : pct(b.fight.accuracy)],
      win: better(a.fight?.accuracy ?? null, b.fight?.accuracy ?? null),
    },
    {
      label: "damage per fight",
      v: [a.fight?.dmgPerFight == null ? "—" : Math.round(a.fight.dmgPerFight), b.fight?.dmgPerFight == null ? "—" : Math.round(b.fight.dmgPerFight)],
      win: better(a.fight?.dmgPerFight ?? null, b.fight?.dmgPerFight ?? null),
    },
    { label: "wins by", v: [finishes(a), finishes(b)] },
    { label: "upset wins", v: [a.upsets || "—", b.upsets || "—"] },
  ];
  const h = guide.h2h;
  return (
    <div className={f.tape}>
      <div className={f.tapeHead}>
        <span style={{ ["--c" as string]: lineup.entrants[0]?.colors.accent }}>{a.name}</span>
        <span className={f.vs}>vs</span>
        <span style={{ ["--c" as string]: lineup.entrants[1]?.colors.accent }}>{b.name}</span>
      </div>
      {rows.map((r) => (
        <div key={r.label} className={f.rowWrap}>
          {r.group ? <div className={f.group}>{r.group}</div> : null}
          <div className={f.row}>
            <span className={f.val} data-best={r.win?.[0] ? "1" : undefined}>
              {r.v[0]}
            </span>
            <span className={f.label}>{r.label}</span>
            <span className={f.val} data-best={r.win?.[1] ? "1" : undefined}>
              {r.v[1]}
            </span>
          </div>
        </div>
      ))}
      <p className={f.h2h}>
        <strong>Head to head:</strong>{" "}
        {!h || !h.meetings
          ? "they haven't met in the last 4 hours."
          : `${h.wins[0] === h.wins[1] ? `level at ${h.wins[0]}–${h.wins[1]}` : `${h.wins[0] > h.wins[1] ? a.name : b.name} leads ${Math.max(...h.wins)}–${Math.min(...h.wins)}`} in ${h.meetings} meeting${h.meetings === 1 ? "" : "s"}. last time: ${[a.name, b.name][h.last[0].winner]} won${h.last[0].how ? ` by ${h.last[0].how}` : ""}, ${ago(h.last[0].ago)}.`}
      </p>
      <FootNote guide={guide} unit="fight" />
    </div>
  );
}

function finishes(e: FormEntry) {
  const list = Object.entries(e.fight?.finishes ?? {}).sort((x, y) => (y[1] ?? 0) - (x[1] ?? 0));
  if (!list.length) return "—";
  return list.map(([k, n]) => `${k} ×${n}`).join(", ");
}

/* ── shared bits for the Chog card and the Derby guide ──────────────────────────────────── */

const whole = (x: number) => `${Math.round(x * 100)}%`;
const one = (x: number) => (Math.round(x * 10) / 10).toFixed(1);
const plusMinus = (x: number) => `${x > 0.05 ? "+" : x < -0.05 ? "−" : ""}${one(Math.abs(x))}`;
const split = (s: { starts: number; wins: number } | undefined) => (!s || !s.starts ? "—" : `${s.wins} win${s.wins === 1 ? "" : "s"} from ${s.starts}`);
/** wins/runs, compact */
const frac = (s: { starts: number; wins: number } | undefined) => (!s || !s.starts ? "—" : `${s.wins}/${s.starts}`);
const better = (x: number | null | undefined, y: number | null | undefined, hi = true): [boolean, boolean] =>
  x == null || y == null || Math.abs(x - y) < 1e-9 ? [false, false] : hi ? [x > y, y > x] : [x < y, y < x];
const accent = (lineup: Lineup, i: number) => lineup.entrants[i]?.colors.accent;

/** a 0–1 bar */
function Bar({ v, c, side }: { v: number | null | undefined; c?: string; side?: "a" | "b" }) {
  const w = v == null ? 0 : Math.max(0.03, Math.min(1, v));
  return (
    <span className={f.bar} data-side={side} aria-hidden>
      <i style={{ width: `${w * 100}%`, ...(c ? { background: c } : {}) }} />
    </span>
  );
}

/** an honest line on where chances come from */
function OddsLine({ children }: { children: ReactNode }) {
  return <p className={f.oddsLine}>{children}</p>;
}

/* ── Chog Fight: the fight-week card ────────────────────────────────────────────────────── */

const STORY: Record<string, [won: string, lost: string]> = {
  domination: ["dominant", "outclassed"],
  comeback: ["off the canvas", "let it slip"],
  seesaw: ["back and forth", "back and forth"],
  slugfest: ["a war", "a war"],
};

/** a mirrored key-rate row: A's bar grows from the middle to the left, B's to the right */
function Duel({ label, a, b, fmt, scale = 1, hi = true, ca, cb, hint }: {
  label: string;
  a: number | null | undefined;
  b: number | null | undefined;
  fmt: (x: number) => string;
  scale?: number;
  hi?: boolean;
  ca?: string;
  cb?: string;
  hint?: string;
}) {
  const [wa, wb] = better(a, b, hi);
  return (
    <div className={f.duel} title={hint}>
      <span className={f.duelSide} data-best={wa ? "1" : undefined}>
        <span className={f.duelVal}>{a == null ? "—" : fmt(a)}</span>
        <Bar v={a == null ? null : a / scale} c={ca} side="a" />
      </span>
      <span className={f.label}>{label}</span>
      <span className={f.duelSide} data-best={wb ? "1" : undefined}>
        <Bar v={b == null ? null : b / scale} c={cb} side="b" />
        <span className={f.duelVal}>{b == null ? "—" : fmt(b)}</span>
      </span>
    </div>
  );
}

function Bio({ e, p, c }: { e: FormEntry; p: FighterProfile | null; c?: string }) {
  return (
    <div className={f.bio} style={{ ["--c" as string]: c }}>
      <div className={f.bioHead}>
        <strong>{e.name}</strong>
        {p ? <span className={f.dim}>{`${p.type} · ${p.stance}`}</span> : null}
      </div>
      {p ? (
        <>
          <ul className={f.traits}>
            {p.strengths.map((s) => (
              <li key={s} data-t="plus">
                {s}
              </li>
            ))}
            {p.weaknesses.map((s) => (
              <li key={s} data-t="minus">
                {s}
              </li>
            ))}
          </ul>
          <p className={f.blurb}>{p.blurb}</p>
        </>
      ) : (
        <p className={f.dim}>no profile yet</p>
      )}
    </div>
  );
}

/** a fighter's last six, one line each: result, opponent, method, how it went, when, its chance */
function FightLog({ e, c }: { e: FormEntry; c?: string }) {
  return (
    <div className={f.log} style={{ ["--c" as string]: c }}>
      <div className={f.logHead}>{e.name}</div>
      {!e.last.length ? (
        <p className={f.dim}>no fights in the last 4 hours</p>
      ) : (
        <ol className={f.logList}>
          {e.last.map((r: FormResult) => {
            const won = r.place === 1;
            const story = r.story ? STORY[r.story]?.[won ? 0 : 1] : undefined;
            return (
              <li key={r.slot}>
                <span className={f.chip} data-won={won ? "1" : undefined}>
                  {won ? "W" : "L"}
                </span>
                <span className={f.logText}>
                  <span>
                    {won ? "beat" : "lost to"} {r.vs}
                  </span>
                  <span className={f.dim}>{[r.how, story, `${whole(r.chance)} going in`, ago(r.ago)].filter(Boolean).join(" · ")}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function FightCard({ guide, lineup }: { guide: FormGuide; lineup: Lineup }) {
  const [a, b] = guide.entries;
  if (!a || !b) return null;
  const ca = accent(lineup, 0);
  const cb = accent(lineup, 1);
  const pa = fighterProfile(a.id);
  const pb = fighterProfile(b.id);
  const A = a.fighter;
  const B = b.fighter;
  const n = guide.window.rounds;
  const decides =
    guide.matchup?.decides ?? `Power today (rating × condition): ${Math.round(a.rating * a.condition)} to ${Math.round(b.rating * b.condition)}, so ${a.name} ${pct(a.chance)}, ${b.name} ${pct(b.chance)}.`;
  const rows: { label: string; v: [ReactNode, ReactNode]; win?: [boolean, boolean] }[] = [
    { label: "record", v: [record(a, false), record(b, false)], win: better(a.rates?.win, b.rates?.win) },
    { label: "streak", v: [streakText(a, false), streakText(b, false)] },
    { label: "as favourite", v: [split(a.rates?.asFav), split(b.rates?.asFav)] },
    { label: "upsets as the outsider", v: [split(a.rates?.asDog), split(b.rates?.asDog)] },
    { label: "wins by", v: [finishes(a), finishes(b)] },
    { label: "knockdowns scored · taken", v: [a.fight ? `${a.fight.kdFor} · ${a.fight.kdAgainst}` : "—", b.fight ? `${b.fight.kdFor} · ${b.fight.kdAgainst}` : "—"] },
    { label: "first knockdown, on average", v: [A?.firstKdRound == null ? "—" : `round ${one(A.firstKdRound)}`, B?.firstKdRound == null ? "—" : `round ${one(B.firstKdRound)}`] },
    {
      label: "damage by round",
      v: [A?.byRound ? A.byRound.map(whole).join(" · ") : "—", B?.byRound ? B.byRound.map(whole).join(" · ") : "—"],
    },
    { label: "won off the canvas", v: [A ? A.offTheCanvas || "—" : "—", B ? B.offTheCanvas || "—" : "—"] },
    { label: "rest", v: [restText(a, "fight"), restText(b, "fight")] },
  ];
  const h = guide.h2h;
  return (
    <div className={f.fc}>
      <div className={f.bill} style={{ ["--ca" as string]: ca, ["--cb" as string]: cb }}>
        <div className={f.corner}>
          <span className={f.fighterName} style={{ ["--c" as string]: ca }}>
            {a.name}
          </span>
          {pa ? <span className={f.nick}>&ldquo;{pa.nickname}&rdquo;</span> : null}
          {pa && !sameWord(pa.style, a.specialty?.label) ? <span className={f.sub}>{pa.style}</span> : null}
          {a.specialty ? <span className={f.spec}>{a.specialty.label}</span> : null}
        </div>
        <span className={f.vsBig}>vs</span>
        <div className={f.corner}>
          <span className={f.fighterName} style={{ ["--c" as string]: cb }}>
            {b.name}
          </span>
          {pb ? <span className={f.nick}>&ldquo;{pb.nickname}&rdquo;</span> : null}
          {pb && !sameWord(pb.style, b.specialty?.label) ? <span className={f.sub}>{pb.style}</span> : null}
          {b.specialty ? <span className={f.spec}>{b.specialty.label}</span> : null}
        </div>
      </div>

      <div className={f.oddsBar} role="img" aria-label={`win chance: ${a.name} ${pct(a.chance)}, ${b.name} ${pct(b.chance)}`}>
        <i style={{ width: `${a.chance * 100}%`, background: ca }} />
        <i style={{ width: `${b.chance * 100}%`, background: cb }} />
      </div>
      <div className={f.oddsLegend}>
        <span>
          <strong>{pct(a.chance)}</strong> · pays ×{a.multiplier.toFixed(2)}
        </span>
        <span className={f.label}>win chance</span>
        <span>
          <strong>{pct(b.chance)}</strong> · pays ×{b.multiplier.toFixed(2)}
        </span>
      </div>
      <div className={f.row}>
        <span className={f.val} data-best={better(a.rating, b.rating)[0] ? "1" : undefined}>
          {a.rating}
        </span>
        <span className={f.label}>rating</span>
        <span className={f.val} data-best={better(a.rating, b.rating)[1] ? "1" : undefined}>
          {b.rating}
        </span>
      </div>
      <div className={f.row}>
        <span className={f.val} data-best={better(a.condition, b.condition)[0] ? "1" : undefined}>
          {conditionText(a.condition)}
        </span>
        <span className={f.label}>condition this round</span>
        <span className={f.val} data-best={better(a.condition, b.condition)[1] ? "1" : undefined}>
          {conditionText(b.condition)}
        </span>
      </div>
      <p className={f.decides}>
        <strong>What decides it</strong> {decides}
      </p>

      {a.specialty && b.specialty ? (
        <>
          <div className={f.group}>specialties · how each one fights</div>
          <div className={f.pair}>
            <Specialty e={a} s={a.specialty} c={ca} />
            <Specialty e={b} s={b.specialty} c={cb} />
          </div>
          <p className={f.specNote}>A specialty shapes how the fight goes and how a win comes, never who wins: that is the odds above.</p>
        </>
      ) : null}

      <div className={f.group}>the fighters</div>
      <div className={f.pair}>
        <Bio e={a} p={pa} c={ca} />
        <Bio e={b} p={pb} c={cb} />
      </div>

      <div className={f.group}>{`key rates · last ${n} fights`}</div>
      <Duel label="win rate" a={a.rates?.win} b={b.rates?.win} fmt={whole} ca={ca} cb={cb} />
      <Duel label="consistency" a={a.rates?.consistency} b={b.rates?.consistency} fmt={whole} ca={ca} cb={cb} hint="share of its fights in which it landed at least 85% of its usual output" />
      <Duel label="drops opponents" a={A?.dropRate} b={B?.dropRate} fmt={whole} ca={ca} cb={cb} hint="share of its fights in which it scored a knockdown" />
      <Duel label="been dropped" a={A?.droppedRate} b={B?.droppedRate} fmt={whole} hi={false} ca={ca} cb={cb} hint="share of its fights in which it was knocked down" />
      <Duel label="accuracy" a={a.fight?.accuracy} b={b.fight?.accuracy} fmt={whole} ca={ca} cb={cb} hint="landed ÷ thrown" />
      <Duel label="landed a fight" a={A?.landed} b={B?.landed} fmt={one} scale={15} ca={ca} cb={cb} />
      <Duel label="damage a landed blow" a={A?.power} b={B?.power} fmt={one} scale={12} ca={ca} cb={cb} />

      <div className={f.group}>recent fights · newest first</div>
      <div className={f.pair}>
        <FightLog e={a} c={ca} />
        <FightLog e={b} c={cb} />
      </div>

      <div className={f.group}>the record</div>
      {rows.map((r) => (
        <div key={r.label} className={f.row}>
          <span className={f.val} data-best={r.win?.[0] ? "1" : undefined}>
            {r.v[0]}
          </span>
          <span className={f.label}>{r.label}</span>
          <span className={f.val} data-best={r.win?.[1] ? "1" : undefined}>
            {r.v[1]}
          </span>
        </div>
      ))}

      {guide.matchup?.notes.length ? (
        <>
          <div className={f.group}>the matchup</div>
          <ul className={f.notes}>
            {guide.matchup.notes.map((x) => (
              <li key={x.k}>
                <strong>{x.title}</strong> {x.text}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className={f.h2h}>
        <strong>Head to head:</strong>{" "}
        {!h || !h.meetings
          ? "they haven't met in the last 4 hours."
          : `${h.wins[0] === h.wins[1] ? `level at ${h.wins[0]}–${h.wins[1]}` : `${h.wins[0] > h.wins[1] ? a.name : b.name} leads ${Math.max(...h.wins)}–${Math.min(...h.wins)}`} in ${h.meetings} meeting${h.meetings === 1 ? "" : "s"}. Last time: ${[a.name, b.name][h.last[0].winner]} won${h.last[0].how ? ` by ${h.last[0].how}` : ""}, ${ago(h.last[0].ago)}.`}
      </p>
      <OddsLine>
        Chances come from rating × today&apos;s condition, nothing else. A fight ends by KO, by pin or on the judges&apos; cards; specialties, styles, profiles and
        history tell you how it might go, not who wins it.
      </OddsLine>
      <FootNote guide={guide} unit="fight" />
    </div>
  );
}

/* ── the Derby: race preview, form table and runner cards ───────────────────────────────── */

function Preview({ p, guide, lineup }: { p: RacePreview; guide: FormGuide; lineup: Lineup }) {
  const name = (i: number) => guide.entries[i]?.name ?? `lane ${i + 1}`;
  const chip = (i: number) => (
    <span key={i} className={f.styleChip} style={{ ["--c" as string]: accent(lineup, i) }}>
      <b>{i + 1}</b>
      {name(i)}
    </span>
  );
  return (
    <section className={f.preview} aria-label="Race preview">
      <div className={f.previewHead}>
        <span>race preview</span>
        <span className={f.dim}>{`${p.field} runner${p.field === 1 ? "" : "s"}`}</span>
      </div>
      <dl className={f.previewList}>
        <div>
          <dt>the field</dt>
          <dd>{p.fieldNote}</dd>
        </div>
        {p.pace ? (
          <div>
            <dt>the pace</dt>
            <dd>
              {p.pace.text}
              <span className={f.styleRow}>
                {(["front", "stalker", "closer"] as const).map((s) =>
                  p.pace![s].length ? (
                    <span key={s} className={f.styleGroup}>
                      <span className={f.styleTag} data-style={s}>{`${RUN_STYLE_LABEL[s]}${p.pace![s].length === 1 ? "" : "s"}`}</span>
                      {p.pace![s].map(chip)}
                    </span>
                  ) : null,
                )}
              </span>
            </dd>
          </div>
        ) : null}
        <div>
          <dt>the draw</dt>
          <dd>{p.draw}</dd>
        </div>
        <div>
          <dt>the favourite</dt>
          <dd>
            <span className={f.grip} data-grip={p.favourite.grip}>
              {p.favourite.grip}
            </span>{" "}
            {p.favourite.text}
          </dd>
        </div>
        {p.notes.map((x) => (
          <div key={x.k}>
            <dt>{x.title.toLowerCase()}</dt>
            <dd>{x.text}</dd>
          </div>
        ))}
      </dl>
      <OddsLine>
        <ClassLine k={p.k} field={p.field} />
      </OddsLine>
    </section>
  );
}

/**
 * Where a Derby chance comes from, honestly for this race. v4: chance ∝ (rating × condition)^k with
 * the favourite held to DERBY_V4.fav (a match race: favMatch), so k is above 1 when the field is
 * close (class tells) and below 1 when the favourite is far clear (the gap is squeezed); every
 * runner is floored at DERBY_V4.minChance.
 */
function ClassLine({ k, field }: { k: number | null; field: number }) {
  if (k === null) return <>Chances come from rating × today&apos;s condition, nothing else.</>;
  const band = field <= 2 ? DERBY_V4.favMatch : DERBY_V4.fav;
  const x = 1.1 ** k;
  const worth = `today, 10% more power is worth ${x > 20 ? "over 20" : x.toFixed(1)}× the chance; nobody is given less than ${pct(DERBY_V4.minChance)}`;
  const tail = " Running styles shape how the race is run, never who wins it.";
  if (k > 1.05) return <>{`Chances come from rating × today's condition; class tells: a small edge in power is a bigger edge in chance (${worth}).${tail}`}</>;
  if (k < 0.95)
    return (
      <>{`Chances come from rating × today's condition, with the favourite held to ${Math.round(band[0] * 100)}–${whole(band[1])}${field <= 2 ? " in a match race" : ""}: today the favourite is far clear on power, so its big edge in power is a smaller edge in chance.${tail}`}</>
    );
  return <>{`Chances come from rating × today's condition, about one for one today (${worth}).${tail}`}</>;
}

/** a runner's card, opened from its row: profile, key rates, records and its last six */
function RunnerCard({ e, id, v4 }: { e: FormEntry; id: string; v4: boolean }) {
  const p = v4 ? runnerProfile(e.id) : null;
  const r = e.rates;
  const x = e.runner;
  const rate = (label: string, v: number | null | undefined, text?: string) => (
    <div className={f.mini}>
      <span className={f.label}>{label}</span>
      <Bar v={v} />
      <span className={f.miniVal}>{text ?? (v == null ? "—" : whole(v))}</span>
    </div>
  );
  return (
    <div className={f.runnerCard} id={id}>
      {p ? (
        <div className={f.rcProfile}>
          <p className={f.rcRaces}>
            <span className={f.styleTag} data-style={p.style}>
              {RUN_STYLE_LABEL[p.style]}
            </span>{" "}
            {p.races}
          </p>
          <p>
            <span className={f.dim}>best trip:</span> {p.trip === "any" ? "any size of field" : `${p.trip} fields`}, {p.tripNote}.
          </p>
          <p>
            <span className={f.dim}>quirk:</span> {p.quirk}
          </p>
          <p className={f.blurb}>{p.blurb}</p>
        </div>
      ) : null}
      <div className={f.rcGrid}>
        <div>
          <div className={f.rcHead}>key rates</div>
          {rate("win rate", r?.win)}
          {rate("top 3 (fields of 4+)", x && x.top3.starts ? x.top3.placed / x.top3.starts : null, x && x.top3.starts ? `${x.top3.placed}/${x.top3.starts}` : "—")}
          {rate("rivals beaten", x?.beat)}
          {rate("consistency", r?.consistency)}
          {rate("early speed", x?.early)}
          {rate("late kick", x?.gained == null ? null : Math.max(0, Math.min(1, x.gained / 3)), x?.gained == null ? "—" : `${plusMinus(x.gained)} pl`)}
        </div>
        <div>
          <div className={f.rcHead}>the record</div>
          <p>
            <span className={f.dim}>as favourite:</span> {split(r?.asFav)}
          </p>
          <p>
            <span className={f.dim}>as an outsider:</span> {split(r?.asDog)}
          </p>
          <p>
            <span className={f.dim}>wins/runs by field size:</span> 2–4: {frac(x?.bySize.small)} · 5–7: {frac(x?.bySize.mid)} · 8–10: {frac(x?.bySize.big)}
          </p>
          <p>
            <span className={f.dim}>photo finishes:</span> {x && x.photos.won + x.photos.lost ? `won ${x.photos.won}, lost ${x.photos.lost}` : "—"}
          </p>
          <p>
            <span className={f.dim}>won from the back half after lap 1:</span> {x ? x.fromBehind || "—" : "—"}
          </p>
          <p>
            <span className={f.dim}>rest:</span> {restText(e, "race")}
          </p>
        </div>
        <div>
          <div className={f.rcHead}>last 6 · newest first</div>
          {!e.last.length ? (
            <p className={f.dim}>no runs in the last 4 hours</p>
          ) : (
            <ol className={f.runs}>
              {e.last.map((res) => (
                <li key={res.slot}>
                  <span className={f.chip} data-won={res.place === 1 ? "1" : undefined} data-place={Math.min(res.place, 4)}>
                    {res.place}
                  </span>
                  <span>
                    {`${ord(res.place)} of ${res.of}`}
                    {res.photo ? <em className={f.photo}>photo</em> : null}
                  </span>
                  <span className={f.dim}>{res.early ? `lap 1: ${ord(res.early)}` : ""}</span>
                  <span className={f.dim}>{`${whole(res.chance)} · ${ago(res.ago)}`}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </div>
  );
}

/** after lap 1: how often it led, and where it usually was (v3 rounds: history, not a running style) */
function earlyText(e: FormEntry) {
  const r = e.race;
  if (!r || r.earlyAvg === null || !r.earlyRuns) return "—";
  const share = e.runner?.early;
  if (share == null) return `led ${r.ledEarly} of ${r.earlyRuns}`;
  return `${whole(share)} · led ${r.ledEarly}/${r.earlyRuns}`;
}

/** the Derby: preview, then the form table (a row opens its runner card) */
function RaceGuide({ guide, lineup }: { guide: FormGuide; lineup: Lineup }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  // v4 by the guide's own data (every entry has a running style), not by the lineup prop's shape
  const v4 = guide.entries.length > 0 && guide.entries.every((e) => !!e.runner?.style);
  const cols = v4 ? 13 : 12;
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const favI = guide.preview?.favourite.i ?? -1;
  return (
    <div className={f.tableWrap}>
      {guide.preview ? <Preview p={guide.preview} guide={guide} lineup={lineup} /> : null}
      <div className={f.scroll} role="region" aria-label="Form table" tabIndex={0}>
        <table className={f.table} data-rich="1">
          <thead>
            <tr>
              <th scope="col">runner</th>
              <th scope="col">chance</th>
              <th scope="col">pays</th>
              {v4 ? <th scope="col">style</th> : null}
              <th scope="col">condition</th>
              <th scope="col">rating</th>
              <th scope="col">last 6</th>
              <th scope="col">wins</th>
              <th scope="col">top 3</th>
              <th scope="col">consistency</th>
              <th scope="col">early speed</th>
              <th scope="col">late kick</th>
              <th scope="col">rest</th>
            </tr>
          </thead>
          <tbody>
            {guide.entries.map((e, i) => {
              const isOpen = open.has(e.id);
              const cardId = `runner-card-${e.id}`;
              const t3 = e.runner?.top3;
              return (
                <Fragment key={e.id}>
                  <tr data-open={isOpen ? "1" : undefined}>
                    <th scope="row">
                      <button type="button" className={f.runnerBtn} aria-expanded={isOpen} aria-controls={isOpen ? cardId : undefined} onClick={() => toggle(e.id)}>
                        <span className={f.lane} style={{ ["--c" as string]: accent(lineup, i) }}>
                          {i + 1}
                        </span>
                        <span className={f.runnerName}>{e.name}</span>
                        {i === favI ? <span className={f.favTag}>fav</span> : null}
                        <span className={f.chev} aria-hidden>
                          ▾
                        </span>
                      </button>
                    </th>
                    <td>
                      <span className={f.chanceCell}>
                        {pct(e.chance)}
                        <Bar v={e.chance / Math.max(0.01, guide.entries.reduce((m, x) => Math.max(m, x.chance), 0))} c={accent(lineup, i)} />
                      </span>
                    </td>
                    <td>×{e.multiplier.toFixed(2)}</td>
                    {v4 ? (
                      <td>
                        {e.runner?.style ? (
                          <span className={f.styleTag} data-style={e.runner.style}>
                            {RUN_STYLE_LABEL[e.runner.style]}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    ) : null}
                    <td data-cond={e.condition >= 1.05 ? "up" : e.condition <= 0.95 ? "down" : undefined}>{conditionText(e.condition)}</td>
                    <td>{e.rating}</td>
                    <td>
                      <Chips e={e} race />
                    </td>
                    <td>{record(e, true)}</td>
                    <td title={t3 && t3.starts ? `${t3.placed} of ${t3.starts} in fields of 4 or more` : undefined}>{t3 ? (t3.starts ? whole(t3.placed / t3.starts) : "—") : e.starts ? pct(e.placed / e.starts) : "—"}</td>
                    <td>{e.rates?.consistency == null ? "—" : whole(e.rates.consistency)}</td>
                    <td>{earlyText(e)}</td>
                    <td>{e.runner?.gained == null ? "—" : `${plusMinus(e.runner.gained)} places`}</td>
                    <td>
                      <span className={f.rest} data-rest={e.rest.state} title={restText(e, "race")}>
                        {e.rest.state}
                      </span>
                      <span className={f.dim}>{e.rest.lastAgo === null ? "" : ` ${ago(e.rest.lastAgo)}`}</span>
                    </td>
                  </tr>
                  {isOpen ? (
                    <tr className={f.cardRow}>
                      <td colSpan={cols}>
                        <RunnerCard e={e} id={cardId} v4={v4} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={f.legend}>
        tap a runner for its card · last 6: finishing positions, newest first · top 3: in fields of 4 or more · consistency: how tight its finishing positions are · early
        speed: the share of its rivals it was ahead of after lap 1
        {v4 ? " · style: how it races (it shapes the running, not the result)" : " (how a race is run changes every race, so this is history, not a running style)"} · late
        kick: places gained from lap 1 to the line · rest: fresh = 3+ rounds off, back-to-back = ran the last round
      </p>
      <FootNote guide={guide} unit="race" />
    </div>
  );
}

export function FormGuidePanel({ guide, failed, retry, lineup, kind }: { guide: FormGuide | null; failed: boolean; retry: () => void; lineup: Lineup; kind: "fight" | "race" }) {
  if (!guide)
    return (
      <div className={f.panel} aria-busy={!failed}>
        {failed ? (
          <p className={f.dim}>
            couldn&apos;t load the form guide.{" "}
            <button type="button" className={f.retry} onClick={retry}>
              try again
            </button>
          </p>
        ) : (
          <p className={f.dim}>reading the last 48 rounds…</p>
        )}
      </div>
    );
  return (
    <div className={f.panel}>
      {kind === "race" ? <RaceGuide guide={guide} lineup={lineup} /> : guide.game === "chog-fight" ? <FightCard guide={guide} lineup={lineup} /> : <Tape guide={guide} lineup={lineup} />}
    </div>
  );
}
