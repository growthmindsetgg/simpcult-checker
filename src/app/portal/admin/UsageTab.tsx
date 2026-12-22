"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/Toast";
import { AREAS, DAILY_LIMIT, FREE_LIMIT, type Area, type Budget, type Day, type GamesMode, type UsageConfig } from "@/lib/server/budget";
import { PLAY } from "@/lib/server/playrules";
import { api, fmt, post, retryPolicy } from "../lib";
import p from "../portal.module.css";
import s from "./usage.module.css";

export type UsageView = { days: Day[]; cfg: UsageConfig; budget: Budget; /** today's busiest wallets */ players: { address: string; rounds: number }[]; mirror: boolean; now: number; /** the database refuses every request, this month's numbers included */ stopped?: boolean };

const AREA_LABEL: Record<Area, string> = { games: "Games", points: "Points and check-ins", other: "Sign-in and the rest" };
const DAY = 86_400_000;
const date = (t: number | string) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function useUsage(fx: string | null, enabled = true) {
  return useQuery({
    queryKey: ["admin", "usage", fx],
    queryFn: () => api<UsageView>("/api/admin/usage"),
    enabled,
    refetchInterval: 300_000,
    retry: retryPolicy,
  });
}

/** what needs the owner's attention, worst first (null: nothing does) */
export function usageAlert(b: Budget): { tone: "bad" | "warn"; title: string; body: string } | null {
  const reset = date(b.resetsAt);
  if (b.per === "day") {
    if (b.level === "over") return { tone: "bad", title: "Today’s limit is used up", body: "The database refuses requests until 00:00 UTC. Boards show the last daily copy." };
    if (b.why === "share") return { tone: "warn", title: "Games are resting until 00:00 UTC", body: `They used today’s share. ${fmt(b.remaining ?? 0)} commands are kept for sign-in, check-ins and reviews.` };
    if (b.level === "watch") return { tone: "warn", title: "Over 70% of today’s limit is used", body: "It starts again at 00:00 UTC." };
    return null;
  }
  if (b.level === "over")
    return { tone: "bad", title: "The monthly limit is used up", body: `The database refuses requests until ${reset}, or until the plan is raised. Boards show the last daily copy.` };
  if (b.level === "saver")
    return { tone: "bad", title: "Running on the reserve", body: `Games are resting. The last ${fmt(b.remaining ?? 0)} commands are kept for sign-in, check-ins and reviews until ${reset}.` };
  if (b.why === "share")
    return { tone: "warn", title: "Games are resting until 00:00 UTC", body: "They used today’s share of the month. Check-ins, posts and reviews carry on as normal." };
  if (b.level === "watch") return { tone: "warn", title: "Over 70% of the month is used", body: `The limit resets on ${reset}. Raise the plan if play keeps growing.` };
  return null;
}

export function UsageAlert({ view, onOpen }: { view?: UsageView; onOpen?: () => void }) {
  const a = view && usageAlert(view.budget);
  if (!a) return null;
  return (
    <section className={s.alert} data-tone={a.tone} role="status">
      <span className={s.alertIcon} aria-hidden>
        !
      </span>
      <span>
        <b>{a.title}</b>
        <span className={s.alertBody}>{a.body}</span>
      </span>
      {onOpen && (
        <button type="button" className="btn btn-ghost" onClick={onOpen}>
          Open usage
        </button>
      )}
    </section>
  );
}

/** the admin page while the database refuses everything: what happened, and the way out */
export function UsageStopped({ view }: { view: UsageView }) {
  return (
    <>
      <UsageAlert view={view} />
      <section className={p.velvet}>
        <h2 className={p.panelTitle}>Get it running again</h2>
        {view.budget.per === "day" ? (
          <p className={p.outText}>Nothing to do: the limit starts again at 00:00 UTC, and the site comes back by itself.</p>
        ) : (
          <ol className={s.steps}>
            <li>In Vercel, open this project, then Storage, then the points database.</li>
            <li>Change its plan. Pay as you go with a monthly budget cap is enough for current play.</li>
            <li>Come back here, open Usage and set the monthly limit to match the plan.</li>
          </ol>
        )}
        <p className={p.standNote}>
          Balances and streaks are kept.{" "}
          {view.mirror ? "Visitors see the last daily copy of the boards, if one has been made." : "Boards are unavailable until then."}
        </p>
      </section>
    </>
  );
}

function DayChart({ days, budget }: { days: Day[]; budget: Budget }) {
  const [at, setAt] = useState<number | null>(null);
  const start = Date.parse(`${budget.month}-01T00:00:00Z`);
  const [y, m] = budget.month.split("-").map(Number);
  const len = Math.round((Date.UTC(y, m, 1) - start) / DAY);
  const byDay = new Map(days.map((d) => [d.day, d]));
  const cols = Array.from({ length: len }, (_, i) => {
    const day = new Date(start + i * DAY).toISOString().slice(0, 10);
    return byDay.get(day) ?? { day, games: 0, points: 0, other: 0, total: 0 };
  });
  const even = budget.limit === null ? null : budget.per === "day" ? budget.limit : Math.round(budget.limit / len);
  const top = Math.max(1, even ?? 0, ...cols.map((c) => c.total)) * 1.08;
  const shown = at !== null ? cols[at] : null;
  return (
    <div>
      <div className={s.legend}>
        {AREAS.map((a) => (
          <span key={a}>
            <i data-area={a} aria-hidden /> {AREA_LABEL[a]}
          </span>
        ))}
        {even !== null && (
          <span>
            <i data-area="even" aria-hidden /> {fmt(even)} a day fits the plan
          </span>
        )}
      </div>
      <div className={s.plot} role="img" aria-label="Commands used per day this month, by area. The table below has every number." onMouseLeave={() => setAt(null)}>
        {even !== null && <span className={s.even} style={{ bottom: `${(even / top) * 100}%` }} />}
        {cols.map((c, i) => (
          <span key={c.day} className={s.col} data-on={at === i} onMouseEnter={() => setAt(i)} onClick={() => setAt(i)}>
            {[...AREAS].reverse().map((a) => c[a] > 0 && <span key={a} className={s.seg} data-area={a} style={{ height: `${(c[a] / top) * 100}%` }} />)}
          </span>
        ))}
        {shown && (
          <span className={s.tip} style={{ left: `${Math.min(82, Math.max(18, ((at! + 0.5) / len) * 100))}%` }}>
            <b>{date(shown.day)}</b>
            {AREAS.map((a) => (
              <span key={a}>
                {AREA_LABEL[a]} <b>{fmt(shown[a])}</b>
              </span>
            ))}
            <span>
              Total <b>{fmt(shown.total)}</b>
            </span>
          </span>
        )}
      </div>
      <div className={s.axis} aria-hidden>
        <span>{date(start)}</span>
        <span>{date(start + (len - 1) * DAY)}</span>
      </div>
      <details className={s.table}>
        <summary>Show the numbers</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Day</th>
              {AREAS.map((a) => (
                <th key={a} scope="col">
                  {AREA_LABEL[a]}
                </th>
              ))}
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {cols
              .filter((c) => c.total > 0)
              .reverse()
              .map((c) => (
                <tr key={c.day}>
                  <th scope="row">{date(c.day)}</th>
                  {AREAS.map((a) => (
                    <td key={a}>{fmt(c[a])}</td>
                  ))}
                  <td>{fmt(c.total)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

const GAMES: { id: GamesMode; label: string; note: string }[] = [
  { id: "auto", label: "Automatic", note: "Games rest for the day once they’ve used its share. Recommended." },
  { id: "open", label: "Keep open", note: "No daily share. Games still stop at the reserve." },
  { id: "closed", label: "Pause games", note: "No new rounds until you change this. Open rounds can finish." },
];

export function UsageTab({ q }: { q: ReturnType<typeof useUsage> }) {
  const qc = useQueryClient();
  const v = q.data;
  const [limit, setLimit] = useState("");
  const [seen, setSeen] = useState("");
  const [rounds, setRounds] = useState("");
  const save = useMutation({
    mutationFn: (patch: { limit?: number | null; games?: GamesMode; rounds?: number; used?: number }) => post<UsageView>("/api/admin/usage", patch),
    onSuccess: (r) => {
      qc.setQueriesData({ queryKey: ["admin", "usage"] }, r);
      setLimit("");
      setSeen("");
      setRounds("");
      toast.ok("Saved", "Every server follows within five minutes.");
    },
    onError: (e) => toast.bad("That didn’t save", (e as Error).message),
  });
  if (!v)
    return (
      <section className={p.velvet} role="status">
        <p className={p.outText} style={{ margin: 0 }}>
          {q.error ? (q.error as Error).message : "Reading the meter…"}
        </p>
      </section>
    );
  const b = v.budget;
  const daily = b.per === "day";
  const free = daily ? DAILY_LIMIT : FREE_LIMIT;
  const pct = b.limit ? Math.min(100, (b.used / b.limit) * 100) : null;
  const month = v.days.filter((d) => d.day.startsWith(b.month) && d.total > 0);
  const partial = !v.cfg.calib || v.cfg.calib.month !== b.month;
  const n = Number(limit.replace(/[,\s]/g, ""));
  const perDay = Number(rounds.replace(/[,\s]/g, ""));
  const u = Number(seen.replace(/[,\s]/g, ""));
  const stat = (k: string, val: string, note?: string) => (
    <div key={k}>
      <div className={p.engravedK}>{k}</div>
      <div className={p.engravedV}>{val}</div>
      {note && <p className={p.standNote}>{note}</p>}
    </div>
  );
  return (
    <>
      <UsageAlert view={v} />
      <section className={p.velvet}>
        <div className={p.panelHead}>
          <h2 className={p.panelTitle}>{daily ? "Today" : "This month"}</h2>
          <span className="t-label">Resets {daily ? "00:00 UTC" : date(b.resetsAt)}</span>
        </div>
        <p className={s.big}>
          {fmt(b.used)} <span>{b.limit === null ? "commands used, no limit on this plan" : `of ${fmt(b.limit)} commands used`}</span>
        </p>
        {pct !== null && (
          <div className={s.meter} role="meter" aria-valuemin={0} aria-valuemax={b.limit!} aria-valuenow={Math.min(b.used, b.limit!)} aria-label={daily ? "Daily limit used" : "Monthly limit used"}>
            <span className={s.fill} data-level={b.level} style={{ width: `${pct}%` }} />
            <span className={s.reserve} style={{ width: `${(b.reserve / b.limit!) * 100}%` }} title={`Reserve: ${fmt(b.reserve)}`} />
          </div>
        )}
        <div className={p.statGrid}>
          {daily
            ? b.todayShare !== null && stat("Games may use", fmt(b.todayShare), "Then they rest until 00:00 UTC")
            : stat("Today", fmt(b.usedToday), b.todayShare === null ? undefined : `Games may play up to ${fmt(b.todayShare)} today`)}
          {b.remaining !== null && stat(daily ? "Left today" : "Left this month", fmt(b.remaining), daily ? undefined : `${b.daysLeft} day${b.daysLeft === 1 ? "" : "s"} to go`)}
          {b.daysOfRunway !== null && stat("Lasts at this pace", b.daysOfRunway > 60 ? "60+ days" : `${b.daysOfRunway} days`)}
          {b.limit !== null && stat("Kept in reserve", fmt(b.reserve), "For sign-in, check-ins and reviews")}
          {stat("Games", b.gamesResting ? "Resting" : "Open", b.why === "owner" ? "Paused by you" : b.why === "share" ? "Back at 00:00 UTC" : b.why === "reserve" ? `Back ${daily ? "at 00:00 UTC" : date(b.resetsAt)}` : undefined)}
          {stat(
            "Daily copy",
            v.cfg.copy?.ok ? date(v.cfg.copy.at) : v.cfg.copy ? "Failed" : "None yet",
            v.cfg.copy?.ok
              ? "Boards are served from it if the database stops"
              : v.cfg.copy
                ? `Tried ${date(v.cfg.copy.at)}. ${/max requests/i.test(v.cfg.copy.why ?? "") ? "The second database is at its own limit." : (v.cfg.copy.why ?? "")}`
                : v.mirror
                  ? "Made every day at 00:05 UTC"
                  : "No second database is connected",
          )}
        </div>
      </section>

      <section className={p.velvet}>
        <h2 className={p.panelTitle}>Day by day</h2>
        <DayChart days={v.days} budget={b} />
        {!daily && partial && month.length > 0 && !month[0].day.endsWith("-01") && (
          <p className={p.standNote}>
            The meter started counting on {date(month[0].day)}. For the full month, copy the number Upstash shows into “Match the meter” below.
          </p>
        )}
      </section>

      <section className={p.velvet}>
        <div className={p.panelHead}>
          <h2 className={p.panelTitle}>Busiest players today</h2>
          <span className="t-label">Limit {fmt(v.cfg.rounds)} rounds</span>
        </div>
        {v.players.length === 0 ? (
          <p className={p.outText}>No rounds yet today.</p>
        ) : (
          <div className={s.table}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Wallet</th>
                  <th scope="col">Rounds asked for</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {v.players.map((x) => (
                  <tr key={x.address}>
                    <th scope="row" title={x.address}>
                      {x.address.slice(0, 6)}…{x.address.slice(-4)}
                    </th>
                    <td>{fmt(Math.min(x.rounds, v.cfg.rounds))}</td>
                    <td>{x.rounds >= v.cfg.rounds ? "Done for today" : x.rounds >= PLAY.slow[0].after ? "Playing a lot" : "Normal"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={p.velvet}>
        <h2 className={p.panelTitle}>Controls</h2>
        <fieldset className={s.choice}>
          <legend>Games</legend>
          {GAMES.map((g) => (
            <label key={g.id} data-on={v.cfg.games === g.id}>
              <input type="radio" name="games-mode" checked={v.cfg.games === g.id} disabled={save.isPending} onChange={() => save.mutate({ games: g.id })} />
              <span>
                <b>{g.label}</b>
                <small>{g.note}</small>
              </span>
            </label>
          ))}
        </fieldset>
        <div className={s.forms}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ limit: n });
            }}
          >
            <label htmlFor="u-limit">{daily ? "Daily limit" : "Monthly limit"}</label>
            <p className={p.standNote}>
              Now {v.cfg.limit === null ? "no limit" : fmt(v.cfg.limit)}. {" "}
              {daily ? "Cloudflare’s free plan answers 100,000 a day." : "Set it to match the Upstash plan. On pay-as-you-go, each $1 of budget is 500,000 commands."}
            </p>
            <div className={s.row}>
              <input id="u-limit" className={s.input} inputMode="numeric" placeholder={daily ? "100,000" : "2,500,000"} value={limit} onChange={(e) => setLimit(e.target.value)} />
              <button className="btn btn-ghost" disabled={save.isPending || !(n >= 100_000)}>
                Save limit
              </button>
            </div>
            <div className={s.row}>
              <button type="button" className={p.textBtn} disabled={save.isPending || v.cfg.limit === free} onClick={() => save.mutate({ limit: free })}>
                Free plan ({fmt(free)})
              </button>
              <button type="button" className={p.textBtn} disabled={save.isPending || v.cfg.limit === null} onClick={() => save.mutate({ limit: null })}>
                No limit (fixed plan)
              </button>
            </div>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ rounds: perDay });
            }}
          >
            <label htmlFor="u-rounds">Rounds per wallet a day</label>
            <p className={p.standNote}>
              Now {fmt(v.cfg.rounds)}, all games together. On a busy day, wallets past {PLAY.busyDaily} rounds rest first.
            </p>
            <div className={s.row}>
              <input id="u-rounds" className={s.input} inputMode="numeric" placeholder={fmt(PLAY.daily)} value={rounds} onChange={(e) => setRounds(e.target.value)} />
              <button className="btn btn-ghost" disabled={save.isPending || !(perDay >= 50)}>
                Save rounds
              </button>
            </div>
          </form>
          {!daily && <form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ used: u });
            }}
          >
            <label htmlFor="u-seen">Match the meter</label>
            <p className={p.standNote}>
              {partial ? "Enter this month’s command count from the Upstash page. The meter counts on from there." : `Matched to ${fmt(v.cfg.calib!.used)} on ${date(v.cfg.calib!.at)}.`}
            </p>
            <div className={s.row}>
              <input id="u-seen" className={s.input} inputMode="numeric" placeholder="Number from Upstash" value={seen} onChange={(e) => setSeen(e.target.value)} />
              <button className="btn btn-ghost" disabled={save.isPending || seen.trim() === "" || !(u >= 0)}>
                Match
              </button>
            </div>
          </form>}
          <div>
            <span className={s.formTitle}>Backup</span>
            <p className={p.standNote}>Every wallet’s balance, streak and season points, as a file to keep.</p>
            <a className="btn btn-ghost" href="/api/admin/backup" download>
              Download backup
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
