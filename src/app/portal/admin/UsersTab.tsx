"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { addDays, type Row, type UserStats } from "@/lib/points/usermath";
import { utcDay } from "@/lib/points/config";
import { api, fmt, retryPolicy } from "../lib";
import p from "../portal.module.css";
import s from "./usage.module.css";

const date = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const span = (r: { from: string; to: string }) => (r.from === r.to ? date(r.from) : `${date(r.from)} to ${date(r.to)}`);
const RANGES = [
  { id: "7", label: "Last 7 days" },
  { id: "30", label: "Last 30 days" },
  { id: "all", label: "All time" },
  { id: "own", label: "Pick dates" },
] as const;
type RangeId = (typeof RANGES)[number]["id"];
const SERIES = [
  { id: "repeat", label: "Repeat users" },
  { id: "first", label: "First day" },
] as const;

function Chart({ rows, by }: { rows: Row[]; by: "day" | "week" }) {
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(1, ...rows.map((r) => r.unique)) * 1.16;
  const shown = at !== null ? rows[at] : null;
  const few = rows.length <= 10;
  return (
    <div>
      <div className={s.legend}>
        {SERIES.map((x) => (
          <span key={x.id}>
            <i data-area={x.id} aria-hidden /> {x.label}
          </span>
        ))}
      </div>
      <div className={s.plot} role="img" aria-label={`Unique users per ${by}, repeat users and first-day users stacked. The table below has every number.`} onMouseLeave={() => setAt(null)}>
        {rows.map((r, i) => (
          <span key={r.from} className={s.col} data-on={at === i} onMouseEnter={() => setAt(i)} onClick={() => setAt(i)}>
            {few && <span className={s.val}>{fmt(r.unique)}</span>}
            {r.first > 0 && <span className={s.seg} data-area="first" style={{ height: `${(r.first / top) * 100}%` }} />}
            {r.repeat > 0 && <span className={s.seg} data-area="repeat" style={{ height: `${(r.repeat / top) * 100}%` }} />}
          </span>
        ))}
        {shown && (
          <span className={s.tip} style={{ left: `${Math.min(82, Math.max(18, ((at! + 0.5) / rows.length) * 100))}%` }}>
            <b>{span(shown)}</b>
            <span>
              Unique users <b>{fmt(shown.unique)}</b>
            </span>
            {SERIES.map((x) => (
              <span key={x.id}>
                {x.label} <b>{fmt(shown[x.id])}</b>
              </span>
            ))}
          </span>
        )}
      </div>
      <div className={s.axis} data-each={few} aria-hidden>
        {(few ? rows : rows.length > 1 ? [rows[0], rows[rows.length - 1]] : rows).map((r) => (
          <span key={r.from}>{date(r.from)}</span>
        ))}
      </div>
    </div>
  );
}

export function UsersTab({ fx }: { fx: string | null }) {
  const [range, setRange] = useState<RangeId>("7");
  const [by, setBy] = useState<"day" | "week">("day");
  const [own, setOwn] = useState({ from: "", to: "" });
  const today = utcDay();
  const ownOk = !!own.from && !!own.to && own.from <= own.to;
  const ask = range === "own" ? (ownOk ? own : { from: addDays(today, -6), to: today }) : { from: range === "all" ? "2026-11-24" : addDays(today, -(Number(range) - 1)), to: today };
  const q = useQuery({
    queryKey: ["admin", "users", fx, ask.from, ask.to],
    queryFn: () => api<UserStats>(`/api/admin/users?from=${ask.from}&to=${ask.to}`),
    placeholderData: keepPreviousData,
    refetchInterval: 300_000,
    retry: retryPolicy,
  });
  const v = q.data;
  if (!v)
    return (
      <section className={p.velvet} role="status">
        <p className={p.outText} style={{ margin: 0 }}>
          {q.error ? (q.error as Error).message : "Counting users…"}
        </p>
      </section>
    );
  const rows = by === "day" ? v.days : v.weeks;
  const stat = (k: string, val: string, note?: string) => (
    <div key={k}>
      <div className={p.engravedK}>{k}</div>
      <div className={p.engravedV}>{val}</div>
      {note && <p className={p.standNote}>{note}</p>}
    </div>
  );
  const r = v.range;
  return (
    <section className={p.velvet} aria-busy={q.isFetching}>
      <div className={p.panelHead}>
        <h2 className={p.panelTitle}>Users</h2>
        <span className="t-label">{span(v)}, UTC days</span>
      </div>
      <div className={s.filters}>
        <div className={s.tabs} role="group" aria-label="Dates">
          {RANGES.map((x) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={range === x.id}
              onClick={() => {
                if (x.id === "own" && !own.from) setOwn({ from: v.from, to: v.to });
                setRange(x.id);
              }}
            >
              {x.label}
            </button>
          ))}
        </div>
        <div className={s.tabs} role="group" aria-label="Show by">
          {(["day", "week"] as const).map((x) => (
            <button
              key={x}
              type="button"
              aria-pressed={by === x}
              onClick={() => {
                setBy(x);
                if (x === "week" && range === "7") setRange("30"); // one week isn't a trend
              }}
            >
              {x === "day" ? "Daily" : "Weekly"}
            </button>
          ))}
        </div>
      </div>
      {range === "own" && (
        <div className={s.row} style={{ marginBottom: 14 }}>
          {(["from", "to"] as const).map((k) => (
            <label key={k} className={s.dates}>
              {k === "from" ? "From" : "To"}
              <input type="date" className={s.input} min={v.start} max={v.today} value={own[k]} onChange={(e) => setOwn({ ...own, [k]: e.target.value })} />
            </label>
          ))}
          {!ownOk && <span role="alert">Pick a first day that comes before the last.</span>}
        </div>
      )}
      <div className={p.statGrid}>
        {stat("Unique users", fmt(r.unique), "Different wallets in these dates")}
        {stat("Repeat users", fmt(r.repeat), r.unique ? `${Math.round((r.repeat / r.unique) * 100)}% of them came on two or more days` : undefined)}
        {stat("First day", fmt(r.first), "Active on one day so far")}
        {stat("Unique users, all time", fmt(v.allTime.unique), `${fmt(v.allTime.repeat)} came back. Since ${date(v.start)}`)}
      </div>
      <Chart key={`${by}${v.from}${v.to}`} rows={rows} by={by} />
      <details className={s.table} open={rows.length <= 10}>
        <summary>Show the numbers</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">{by === "day" ? "Day" : "Week"}</th>
              <th scope="col">Unique</th>
              <th scope="col">Repeat</th>
              <th scope="col">First day</th>
              <th scope="col">Signed in</th>
            </tr>
          </thead>
          <tbody>
            {[...rows].reverse().map((x) => (
              <tr key={x.from}>
                <th scope="row">{span(x)}</th>
                <td>{fmt(x.unique)}</td>
                <td>{fmt(x.repeat)}</td>
                <td>{fmt(x.first)}</td>
                <td>{x.signedIn === null ? "–" : fmt(x.signedIn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <p className={p.standNote}>
        A user is a wallet that checked in, played or posted that day. A person with two wallets counts twice, and visitors who never sign in aren’t counted.
        “Signed in” also counts wallets that only looked at their points, from {date(v.since)}. Weeks start on Monday.
      </p>
    </section>
  );
}
