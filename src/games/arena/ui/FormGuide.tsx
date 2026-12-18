"use client";

/**
 * The form guide in a live room: a short line on every contestant card (record, rest) and, on
 * demand, the full guide: what sets the odds (rating × this round's condition) and each one's
 * history in the game's recent rounds. Fights get a tale of the tape and their head-to-head; the
 * Derby gets a form table. Data: /api/games/arena/live/form (computed from revealed rounds only).
 */
import { useEffect, useState, type ReactNode } from "react";
import type { Lineup } from "../engine";
import type { FormEntry, FormGuide, RestState } from "../live/form";
import type { LiveGame } from "../live/schedule";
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

/** one line for a contestant card: record and rest */
export function cardLine(e: FormEntry | undefined, race: boolean) {
  if (!e) return null;
  const rec = !e.starts ? "new" : race ? `${e.wins}/${e.starts} wins` : `${e.wins}–${e.starts - e.wins}`;
  return { rec, rest: REST[e.rest.state] as string, state: e.rest.state };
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

/** after lap 1: how often it led, and where it usually was */
function earlyText(r: { earlyAvg: number | null; ledEarly: number; earlyRuns: number } | undefined, field: number) {
  if (!r || r.earlyAvg === null || !r.earlyRuns) return "—";
  const third = field / 3;
  const x = r.earlyAvg;
  const where = x <= third + 0.5 ? "up front" : x <= 2 * third + 0.5 ? "mid-pack" : "from behind";
  return `led ${r.ledEarly} of ${r.earlyRuns} · ${where} (${x.toFixed(1)})`;
}

/** the Derby: a form table */
function Table({ guide, lineup }: { guide: FormGuide; lineup: Lineup }) {
  const field = lineup.entrants.length;
  return (
    <div className={f.tableWrap}>
      <div className={f.scroll} role="region" aria-label="Form table" tabIndex={0}>
        <table className={f.table}>
          <thead>
            <tr>
              <th scope="col">runner</th>
              <th scope="col">chance</th>
              <th scope="col">pays</th>
              <th scope="col">rating</th>
              <th scope="col">condition</th>
              <th scope="col">last 6</th>
              <th scope="col">wins</th>
              <th scope="col">top 3</th>
              <th scope="col">avg finish</th>
              <th scope="col">lap 1</th>
              <th scope="col">rest</th>
            </tr>
          </thead>
          <tbody>
            {guide.entries.map((e, i) => (
              <tr key={e.id}>
                <th scope="row">
                  <span className={f.lane} style={{ ["--c" as string]: lineup.entrants[i]?.colors.accent }}>
                    {i + 1}
                  </span>
                  {e.name}
                </th>
                <td>{pct(e.chance)}</td>
                <td>×{e.multiplier.toFixed(2)}</td>
                <td>{e.rating}</td>
                <td data-cond={e.condition >= 1.05 ? "up" : e.condition <= 0.95 ? "down" : undefined}>{conditionText(e.condition)}</td>
                <td>
                  <Chips e={e} race />
                </td>
                <td>{record(e, true)}</td>
                <td>{e.starts ? pct(e.placed / e.starts) : "—"}</td>
                <td>{e.race?.avgFinish == null ? "—" : e.race.avgFinish.toFixed(1)}</td>
                <td>{earlyText(e.race, field)}</td>
                <td>
                  <span className={f.rest} data-rest={e.rest.state} title={restText(e, "race")}>
                    {e.rest.state}
                  </span>
                  <span className={f.dim}>{e.rest.lastAgo === null ? "" : ` ${ago(e.rest.lastAgo)}`}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={f.legend}>
        last 6: finishing positions, newest first · lap 1: how often it led after the first lap, and where it usually was (how a race is run changes every race, so this is history, not a running style) · rest: fresh = 3+ rounds off, back-to-back = ran the last round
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
  return <div className={f.panel}>{kind === "fight" ? <Tape guide={guide} lineup={lineup} /> : <Table guide={guide} lineup={lineup} />}</div>;
}
