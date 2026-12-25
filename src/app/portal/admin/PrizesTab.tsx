"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { toast } from "@/components/Toast";
import { short } from "@/lib/config";
import { POINTS_CONFIG, prizeLimitDay } from "@/lib/points/config";
import type { PrizeCheck, PrizeWallet, PrizeWeek, PrizeWeeks } from "@/lib/server/prizeWeeks";
import { adminError, api, fmt, post, retryPolicy, signed } from "../lib";
import s from "../portal.module.css";
import u from "./usage.module.css";
import p from "./prizes.module.css";

const PATH = "/api/admin/points/gameweek";
const DAY = 86_400_000;

/** the weekly prize lists; loaded with the page, so the tab can say that one waits */
export const usePrizes = (fx: string | null, enabled: boolean) =>
  useQuery({ queryKey: ["admin", "prizes", fx], queryFn: () => api<PrizeWeeks>(PATH), enabled, retry: retryPolicy, staleTime: 60_000, refetchOnWindowFocus: false });

/** "21 to 27 December" */
function days(w: PrizeWeek): string {
  const d = (t: number, month: boolean) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", ...(month ? { month: "long" } : {}) }).format(t);
  const [from, to] = [w.endsAt - 7 * DAY, w.endsAt - DAY];
  return `${d(from, new Date(from).getUTCMonth() !== new Date(to).getUTCMonth())} to ${d(to, true)}`;
}
/** "Monday at 06:00 UTC" */
const clock = (t: number) =>
  `${new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long" }).format(t)} at ${new Date(t).toISOString().slice(11, 16)} UTC`;
/** "2026-11-25" → "25 November" */
const dayOf = (d: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "long" }).format(new Date(d));
const label = (x: { address: string; name?: string }) => (x.name ? `${x.name} (${short(x.address)})` : short(x.address));
const times = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

export function PrizesTab({ q }: { q: UseQueryResult<PrizeWeeks, unknown> }) {
  if (q.isLoading)
    return (
      <section className={s.velvet} aria-busy="true">
        <p className={s.boardEmpty}>Loading the weekly prizes…</p>
      </section>
    );
  if (!q.data)
    return (
      <section className={s.velvet} role="alert">
        <p className={s.outText} style={{ margin: 0 }}>
          {(q.error as Error)?.message ?? "Couldn’t load the weekly prizes."}
        </p>
        <button type="button" className={s.textBtn} onClick={() => q.refetch()}>
          Try again
        </button>
      </section>
    );
  const { weeks, current, notReady, notYet } = q.data;
  return (
    <>
      <section className={s.velvet}>
        <h2 className={s.panelTitle}>Weekly prizes</h2>
        <p className={s.outText} style={{ margin: "10px 0 0", fontSize: 15 }}>
          Nobody gets a weekly prize until you approve the list here. If you skip a wallet, its prize goes to the next one.
        </p>
        <p className={s.standNote}>
          {current.week < POINTS_CONFIG.gameWeek.limitFrom ? `From ${prizeLimitDay()}, a` : "A"} prize is never higher than what the wallet bet that
          week. The rest isn’t paid to anybody.
        </p>
        <p className={s.standNote}>
          <b>Often opposite</b> marks two wallets that bet on different fighters in at least 10 fights, and in at least 3 of every 4 fights they
          shared. It’s a hint, not proof: you decide.
        </p>
        {notYet && (
          <p className={s.standNote} role="status">
            Last week’s list is made on {clock(notYet.readyAt)}, when its last rounds are paid.
          </p>
        )}
        {notReady && (
          <p className={s.standNote} role="status">
            Last week’s list isn’t ready yet.{" "}
            <button type="button" className={s.textBtn} disabled={q.isFetching} onClick={() => q.refetch()}>
              Try again
            </button>
          </p>
        )}
      </section>
      {weeks.map((w) => (
        <Week key={w.week} w={w} title={w.endsAt === current.endsAt - 7 * DAY ? "Last week" : "Earlier week"} refreshing={q.isFetching} onRefresh={() => q.refetch()} />
      ))}
      <Week w={current} title="This week so far" refreshing={q.isFetching} onRefresh={() => q.refetch()} />
    </>
  );
}

const STATUS: Record<PrizeWeek["status"], { text: string; tone: string }> = {
  running: { text: "Still running", tone: "warn" },
  waiting: { text: "Waiting for you", tone: "warn" },
  paying: { text: "Not fully paid", tone: "bad" },
  paid: { text: "Paid", tone: "ok" },
  empty: { text: "No winners", tone: "ok" },
};

function Week({ w, title, refreshing, onRefresh }: { w: PrizeWeek; title: string; refreshing: boolean; onRefresh: () => void }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const waiting = w.status === "waiting";
  const winners = w.wallets.filter((x) => x.prize > 0);
  const unpaid = winners.filter((x) => !x.paid);
  const total = unpaid.reduce((a, x) => a + x.prize, 0);
  const act = useMutation({
    mutationFn: (b: { action: "approve"; winners: string[] } | { action: "skip" | "unskip"; address: string }) =>
      post<{ paid?: number; unpaid?: number; done?: boolean }>(PATH, { week: w.week, ...b }),
    onSuccess: (r, b) => {
      if (b.action === "skip") toast.ok("Wallet skipped", "Its prize goes to the next one.");
      else if (b.action === "unskip") toast.ok("Wallet is back on the list");
      else if (r.done) toast.ok("Prizes paid", times(r.paid ?? 0, "wallet"));
      else toast.bad("Some prizes didn’t go out", `${r.paid ?? 0} paid, ${r.unpaid ?? 0} not yet. Press “Pay the rest” to try again.`);
    },
    onError: (e) => toast.bad("Nothing was changed", adminError(e)),
    onSettled: () => {
      setAsking(false);
      return qc.invalidateQueries({ queryKey: ["admin", "prizes"] });
    },
  });
  const busy = act.isPending || refreshing;
  let place = 0;
  return (
    <section className={s.velvet} aria-busy={act.isPending}>
      <div className={s.panelHead}>
        <h2 className={s.panelTitle}>
          {title}, {days(w)}
        </h2>
        <span className={p.flag} data-tone={STATUS[w.status].tone}>
          {STATUS[w.status].text}
        </span>
      </div>
      {!w.wallets.length && <p className={s.boardEmpty}>{w.status === "running" ? "No games played this week yet." : "Nobody qualified for a prize."}</p>}
      <ol className={p.list}>
        {w.wallets.map((x) => (
          <li key={x.address} className={p.wallet} data-skipped={x.skipped || x.forfeited}>
            <span className={p.place}>{x.prize > 0 ? ++place : "–"}</span>
            <div className={p.main}>
              <p className={p.who}>
                <b title={x.address}>{label(x)}</b>
                <span className={p.prize}>
                  {x.forfeited ? "No prize" : x.skipped ? "Skipped" : x.prize > 0 ? `+${fmt(x.prize)}${w.status === "running" ? "" : x.paid ? " paid" : x.error ? " not paid" : ""}` : w.status === "running" ? "No prize yet" : "Next in line"}
                </span>
              </p>
              <p className={p.facts}>
                Made {signed(x.net)} in {times(x.rounds, "round")}
                {x.error ? (x.error === "forfeited" ? " · not paid: its Points were taken away" : ` · couldn’t pay: ${x.error}`) : ""}
              </p>
              {x.full !== undefined && <p className={p.facts}>Limited to what it bet that week. The whole prize for this place is {fmt(x.full)}.</p>}
              {x.forfeited && <p className={p.facts}>Its Points were taken away. It gets no prize, the next one moves up.</p>}
              {x.check ? (
                <Check c={x.check} staked={x.staked} />
              ) : (
                (w.status === "running" || waiting || w.status === "paying") && <p className={p.facts}>Its purchases and bets couldn’t be read. Open the page again.</p>
              )}
              <Met x={x} />
              {waiting && !x.forfeited && (x.prize > 0 || x.skipped) && (
                <button
                  type="button"
                  className={s.textBtn}
                  disabled={busy}
                  aria-label={`${x.skipped ? "Put back" : "Skip"} ${label(x)}`}
                  onClick={() => act.mutate({ action: x.skipped ? "unskip" : "skip", address: x.address })}
                >
                  {x.skipped ? "Put back" : "Skip this wallet"}
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
      {w.wallets.length > 0 && w.liveUpToDate !== true && (
        <p className={s.standNote} role="status">
          {w.liveUpToDate === undefined ? "The live rounds couldn’t be read, so the opposite bets are missing here." : "Still counting the live rounds, so the opposite bets may be too low."}{" "}
          <button type="button" className={s.textBtn} disabled={busy} onClick={onRefresh}>
            Refresh
          </button>
        </p>
      )}
      {(waiting || w.status === "paying") && (
        <div className={u.row}>
          {asking ? (
            <>
              <p className={p.ask}>{winners.length ? `Pay ${fmt(total)} points to ${times(unpaid.length, "wallet")} now? You can’t undo this.` : "Close this week without paying anyone? You can’t undo this."}</p>
              <button type="button" className="btn" disabled={busy} aria-busy={act.isPending} onClick={() => act.mutate({ action: "approve", winners: winners.map((x) => x.address) })}>
                {winners.length ? "Yes, pay them" : "Yes, close it"}
              </button>
              <button type="button" className="btn btn-ghost" disabled={act.isPending} onClick={() => setAsking(false)}>
                Cancel
              </button>
            </>
          ) : (
            <button type="button" className="btn" disabled={busy} onClick={() => setAsking(true)}>
              {w.status === "paying" ? "Pay the rest" : winners.length ? `Approve and pay ${fmt(total)}` : "Close without prizes"}
            </button>
          )}
        </div>
      )}
      {w.approved && (
        <p className={s.standNote}>
          Approved by {w.approved.by.startsWith("0x") ? short(w.approved.by) : "the admin password"} on{" "}
          {new Date(w.approved.at).toLocaleString("en-GB", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}
        </p>
      )}
      {!w.approval && <p className={s.standNote}>This week was paid automatically, before approvals existed.</p>}
    </section>
  );
}

/** what to look at before paying this wallet: what it bought, how new it is, what it bet */
/** `staked`: what it bet that week, counted bet by bet; without it the kept records say how much, at least */
function Check({ c, staked }: { c: PrizeCheck; staked?: number }) {
  const least = c.complete ? "" : "at least ";
  return (
    <>
      <p className={p.facts}>
        {c.bought ? `Bought in the shop: ${fmt(c.bought)} sPoints` : "Never bought"} · First day: {c.firstDay ? dayOf(c.firstDay) : "not on record"}
      </p>
      <p className={p.facts}>
        Bet this week: {staked === undefined ? least : ""}
        {fmt(staked ?? c.staked)} · Biggest single payout: {least}
        {fmt(c.biggestWin)}
        {c.complete ? "" : ". Its records don’t reach back to Monday."}
      </p>
      {c.carriedIn !== 0 && <p className={p.facts}>{signed(c.carriedIn)} Points of this come from bets placed before the week began.</p>}
      {!c.carriedComplete && <p className={p.facts}>For some bets it can’t be told when they were placed.</p>}
    </>
  );
}

/** who this wallet met in the live rounds, and how often on the other side */
function Met({ x }: { x: PrizeWallet }) {
  if (!x.live) return null;
  if (!x.live.rounds) return <p className={p.facts}>No live rounds this week.</p>;
  if (!x.live.with.length) return <p className={p.facts}>{times(x.live.rounds, "live round")}, never with another wallet.</p>;
  return (
    <ul className={p.met} aria-label={`Wallets it shared live rounds with (${fmt(x.live.rounds)} live rounds)`}>
      {x.live.with.map((o) => (
        <li key={o.address} data-often={o.often}>
          {o.often && (
            <span className={p.flag} data-tone="bad">
              Often opposite
            </span>
          )}
          <span>
            <b title={o.address}>{label(o)}</b>:{" "}
            {o.fights ? `against each other in ${fmt(o.against)} of ${times(o.fights, "shared fight")}` : "no shared fights"}
            {o.races ? `, ${times(o.races, "Derby race")} together` : ""}
            {o.against ? `. In those fights this wallet made ${signed(o.net)}, the other ${signed(o.otherNet)}.` : "."}
          </span>
        </li>
      ))}
    </ul>
  );
}
