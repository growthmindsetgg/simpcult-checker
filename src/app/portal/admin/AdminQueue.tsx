"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { WalletButton } from "@/components/wallet/WalletButton";
import { toast } from "@/components/Toast";
import { useSession } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import { short } from "@/lib/config";
import { seasonAt, type BucketId, type PoolId } from "@/lib/points/config";
import {
  ApiError,
  api,
  BUCKET_LABEL,
  fmt,
  isWarming,
  KIND_LABEL,
  POOL_LABEL,
  post,
  retryPolicy,
  rovingKeyDown,
  shares,
  slipNo,
  timeAgo,
  useNow,
  type Submission,
  type SubmissionKind,
} from "../lib";
import { fixtureSession, useFixture } from "../fixtures";
import { WarmingUp } from "../parts";
import s from "../portal.module.css";

type Queue = {
  /** alpha only: X posts are checked and paid by the machine */
  pending: Submission[];
  /** X slips still pending from before auto-checking (2026-11-28) */
  legacy?: Submission[];
  reviewed: Submission[];
  rewards: Record<SubmissionKind, { default: number; min: number; max: number }>;
};

type Stats = {
  overview: {
    season: number;
    pools: { pool: PoolId; budget: number; emitted: number }[];
    house: { out: number; in: number };
    simps: number;
  };
  seasonBudget: number;
  lastHoldingRun: null | { day: string; owners: number; tokensCounted: number; snapshotsTaken: number; errors: string[] };
  snapshots: { index: number; scheduledAt: number; takenAt: number; tokens: number; missing: number }[];
  persistent: boolean;
};

type Drop = { pot: number; paid: number; burnt: number; recipients: number; wallets: number; instantLeftover?: number };
type Settlement = {
  season: number;
  root: string;
  total: number;
  count: number;
  frozenAt: number;
  entries: [string, number][];
  drops?: Record<BucketId, Drop>;
  burnt?: number;
  posters?: number;
};
type Payout = { credited: number; total: number; done: boolean };

const MODES = ["grant", "revoke"] as const;
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function AdminQueue() {
  const mounted = useMounted();
  const fx = useFixture();
  const real = useSession();
  const address = fx ? fixtureSession(fx).address : (real.session?.address ?? null);
  const queue = useQuery({
    queryKey: ["admin", "queue", fx],
    queryFn: () => api<Queue>("/api/admin/points/queue"),
    enabled: mounted && !!address,
    retry: retryPolicy,
  });
  const forbidden = queue.error instanceof ApiError && (queue.error.status === 403 || queue.error.status === 401);

  return (
    <div className={s.desk}>
      <header className={s.mast}>
        <div>
          <p className="t-eyebrow">Back office</p>
          <h1 className={s.mastTitle}>The pit boss</h1>
          <p className={s.mastLead}>Review alpha, hand out bonuses, count holding, close a season for settlement.</p>
        </div>
        <Link className="btn btn-ghost" href={`/portal${fx ? `?fixture=${fx}` : ""}`}>
          Back to points
        </Link>
      </header>

      {!mounted ? null : isWarming(queue.error) ? (
        <WarmingUp />
      ) : !address ? (
        <section className={s.velvet}>
          <p className={s.outText} style={{ margin: "0 0 16px" }}>
            Connect and sign in with an admin wallet.
          </p>
          <WalletButton variant="quiet" />
        </section>
      ) : forbidden ? (
        <section className={s.velvet}>
          <p className={s.outText} style={{ margin: 0 }}>
            {(queue.error as ApiError).code === "siwe_required"
              ? "Admin needs a signature sign-in. Sign out, then verify by signing."
              : `${short(address)} isn’t on the admin list (POINTS_ADMINS).`}
          </p>
        </section>
      ) : queue.isLoading ? (
        <section className={cx(s.paper, s.printing)} aria-busy="true">
          <span>Pulling the pile…</span>
          <span className={s.printingLine} style={{ width: "80%" }} />
          <span className={s.printingLine} style={{ width: "60%" }} />
        </section>
      ) : queue.data ? (
        <div className={s.adminGrid}>
          <StatsPanel fx={fx} />
          <Pending q={queue.data} />
          <div className={cx(s.adminGrid, s.adminTwo)}>
            <GrantForm />
            <SettlePanel fx={fx} />
          </div>
          <WalletTools />
          <Reviewed rows={queue.data.reviewed} />
        </div>
      ) : (
        <section className={s.velvet} role="alert">
          <p className={s.outText} style={{ margin: 0 }}>
            {(queue.error as Error)?.message}
          </p>
        </section>
      )}
    </div>
  );
}

function StatsPanel({ fx }: { fx: string | null }) {
  const qc = useQueryClient();
  const stats = useQuery({ queryKey: ["admin", "stats", fx], queryFn: () => api<Stats>("/api/admin/points/stats"), retry: retryPolicy });
  const run = useMutation({
    mutationFn: () => post<{ tokensCounted: number; snapshotsTaken: number; errors: string[] }>("/api/admin/points/holding", {}),
    onSuccess: (r) => {
      toast.ok(
        "Holding counted",
        `${r.tokensCounted} NFT holding days added${r.snapshotsTaken ? ` · ${r.snapshotsTaken} snapshot taken` : ""}${r.errors.length ? ` · ${r.errors.length} errors` : ""}`,
      );
      qc.invalidateQueries({ queryKey: ["admin", "stats"] });
    },
    onError: (e) => toast.bad("Holding run failed", (e as Error).message),
  });
  const d = stats.data;
  const stat = (k: string, v: string) => (
    <div key={k}>
      <div className={s.engravedK}>{k}</div>
      <div className={s.engravedV}>{v}</div>
    </div>
  );
  return (
    <section className={s.velvet}>
      <div className={s.panelHead}>
        <h2 className={s.panelTitle}>
          Season {d?.overview.season ?? "—"}
        </h2>
        <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          {d && !d.persistent && (
            <span className="t-label" style={{ color: "var(--d-bad)" }}>
              in-memory store: set UPSTASH_* to keep data
            </span>
          )}
          <button className="btn btn-ghost" disabled={run.isPending} aria-busy={run.isPending} onClick={() => run.mutate()}>
            {run.isPending ? <span className={s.spin} aria-hidden /> : null} Count holding now
          </button>
        </span>
      </div>
      {d && (
        <div className={s.statGrid}>
          {d.overview.pools.map((p) => stat(POOL_LABEL[p.pool], `${fmt(p.emitted)} / ${fmt(p.budget)}`))}
          {stat("Earners", fmt(d.overview.simps))}
          {stat(
            "Surprise checks taken",
            `${d.snapshots.length} / 5${d.snapshots.length ? ` · last ${new Date(d.snapshots[d.snapshots.length - 1].takenAt).toISOString().slice(5, 16).replace("T", " ")}` : ""}`,
          )}
          {stat("Games in / out", `${fmt(d.overview.house.in)} / ${fmt(d.overview.house.out)}`)}
          {stat(
            "Last holding run",
            d.lastHoldingRun ? `${d.lastHoldingRun.tokensCounted} NFT holding days` : "Not today",
          )}
        </div>
      )}
    </section>
  );
}

function Pending({ q }: { q: Queue }) {
  const now = useNow(30_000);
  return (
    <section className={s.velvet}>
      <div className={s.panelHead}>
        <h2 className={s.panelTitle}>
          The alpha pile
        </h2>
        <span className="t-label">{q.pending.length} waiting</span>
      </div>
      <p className={s.standNote} style={{ marginBottom: 14 }}>
        X posts never come here: the machine reads them on X and pays or refuses them on the spot. Only alpha needs a human.
      </p>
      {q.pending.length === 0 ? (
        <p className={s.boardEmpty}>Pile’s empty. Go touch grass.</p>
      ) : (
        <ul className={s.queue}>
          {q.pending.map((x) => (
            <PendingSlip key={x.id} sub={x} bounds={q.rewards[x.kind]} now={now} />
          ))}
        </ul>
      )}
      {!!q.legacy?.length && (
        <>
          <div className={s.panelHead} style={{ marginTop: 24 }}>
            <h3 className="t-label" style={{ margin: 0 }}>
              Older X posts ({q.legacy.length})
            </h3>
          </div>
          <p className={s.standNote} style={{ marginBottom: 14 }}>
            Sent before X posts were checked automatically. Clear them once; a pending claim post blocks the season close.
          </p>
          <ul className={s.queue}>
            {q.legacy.map((x) => (
              <PendingSlip key={x.id} sub={x} bounds={q.rewards[x.kind]} now={now} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function PendingSlip({
  sub,
  bounds,
  now,
}: {
  sub: Submission;
  bounds: { default: number; min: number; max: number };
  now: number | null;
}) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState(String(bounds.default));
  const [note, setNote] = useState("");
  const review = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      post("/api/admin/points/review", {
        id: sub.id,
        action,
        note: note || undefined,
        ...(action === "approve" ? { amount: Number(amount) } : {}),
      }),
    onSuccess: (_, action) => {
      toast.ok(action === "approve" ? "Paid" : "Voided");
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => toast.bad("Review failed", (e as Error).message),
  });

  return (
    <li className={cx(s.paper, s.queueSlip)}>
      <div className={s.printedHead} style={{ margin: 0, flexWrap: "wrap" }}>
        <span>
          {KIND_LABEL[sub.kind]} · no. {slipNo(sub.id)}
        </span>
        <span>
          {short(sub.address)} · {now !== null ? timeAgo(sub.createdAt, now) : ""}
        </span>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {sub.handle && <span className={s.mono} style={{ fontSize: 13 }}>@{sub.handle}</span>}
        {sub.handle && !sub.handleVerified && (
          <span className={s.flag} data-tone="warn" title="this wallet never proved it owns the handle">
            Handle unverified
          </span>
        )}
        {sub.check && (
          <span className={s.flag} data-tone={!sub.check.reachable ? "warn" : sub.check.keyword ? "ok" : "bad"}>
            {!sub.check.reachable ? "X didn’t answer" : `by @${sub.check.author} · ${sub.check.keyword ? "keyword ✓" : "no keyword"}`}
          </span>
        )}
      </div>
      <div className={s.slipBlurb} style={{ overflowWrap: "anywhere" }}>
        {sub.url ? (
          <a href={sub.url} target="_blank" rel="noreferrer" className={s.proofLink}>
            {sub.url}
          </a>
        ) : (
          <>
            <strong>{sub.title}</strong>
            {sub.note && <p style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>{sub.note}</p>}
            {(sub.proof ?? []).map((p) => (
              <div key={p}>
                <a href={p} target="_blank" rel="noreferrer nofollow" className={s.proofLink}>
                  {p}
                </a>
              </div>
            ))}
          </>
        )}
      </div>
      <div className={s.inline}>
        <label className={s.srOnly} htmlFor={`amt-${sub.id}`}>
          Reward (1,000 = 1 share)
        </label>
        <input
          id={`amt-${sub.id}`}
          className={s.field}
          style={{ flex: "0 1 130px" }}
          type="number"
          inputMode="numeric"
          min={bounds.min}
          max={bounds.max}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <label className={s.srOnly} htmlFor={`note-${sub.id}`}>
          Note to the simp
        </label>
        <input
          id={`note-${sub.id}`}
          className={s.field}
          placeholder="Note (optional, they see it)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <button className="btn btn-ghost btn-on-paper" disabled={review.isPending} onClick={() => review.mutate("approve")}>
          Pay
        </button>
        <button className={cx(s.inkBtn, s.rejectBtn)} disabled={review.isPending} onClick={() => review.mutate("reject")}>
          Void
        </button>
      </div>
      <span className={s.slipHint}>
        Range {fmt(bounds.min)}–{fmt(bounds.max)} ({shares(bounds.min)}–{shares(bounds.max)} shares)
        {Number(amount) > 0 ? `. This pays ${shares(Number(amount))} share${Number(amount) === 1000 ? "" : "s"}` : ""}
        {sub.kind === "alpha"
          ? " in today’s pot; 1,000 = 1 share, and the wallet’s day total is capped at 5% of the pot."
          : "."}
      </span>
    </li>
  );
}

function newRef() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now());
}

function GrantForm() {
  const qc = useQueryClient();
  const [address, setAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [bucket, setBucket] = useState<BucketId>("active");
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<"grant" | "revoke">("grant");
  const [refId, setRefId] = useState(newRef);
  const m = useMutation({
    mutationFn: () => post<{ balance: number }>("/api/admin/points/grant", { address, amount: Number(amount), bucket, note, mode, refId }),
    onSuccess: (r) => {
      toast.ok(mode === "grant" ? "Granted" : "Revoked", `New balance ${fmt(r.balance)}`);
      setAmount("");
      setNote("");
      setRefId(newRef());
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => toast.bad("That didn’t go through", (e as Error).message),
  });
  return (
    <form
      className={cx(s.paper, s.slip)}
      onSubmit={(e) => {
        e.preventDefault();
        m.mutate();
      }}
    >
      <div className={s.member}>
        <span className={s.payTitle} style={{ fontSize: 26 }}>
          Grant / revoke
        </span>
        <span className={s.rollSwitch} role="tablist" aria-label="Grant or revoke" style={{ margin: 0 }}>
          {MODES.map((x) => (
            <button
              type="button"
              role="tab"
              key={x}
              id={`mode-${x}`}
              aria-selected={mode === x}
              tabIndex={mode === x ? 0 : -1}
              onClick={() => setMode(x)}
              onKeyDown={(e) => rovingKeyDown(e, MODES, mode, setMode, (id) => `mode-${id}`)}
            >
              {x === "grant" ? "Grant" : "Revoke"}
            </button>
          ))}
        </span>
      </div>
      <div>
        <label className={s.slipLabel} htmlFor="g-addr">
          Wallet
        </label>
        <input id="g-addr" className={s.field} placeholder="0x…" value={address} onChange={(e) => setAddress(e.target.value)} autoComplete="off" />
      </div>
      <div className={s.inline}>
        <div style={{ flex: "1 1 140px" }}>
          <label className={s.slipLabel} htmlFor="g-amt">
            Amount (points)
          </label>
          <input id="g-amt" className={s.field} type="number" inputMode="numeric" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div style={{ flex: "1 1 140px" }}>
          <label className={s.slipLabel} htmlFor="g-pool">
            Pool
          </label>
          <select id="g-pool" className={cx(s.field, s.selectField)} value={bucket} onChange={(e) => setBucket(e.target.value as BucketId)}>
            {(["active", "card", "amu"] as const).map((b) => (
              <option key={b} value={b}>
                {BUCKET_LABEL[b]}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div>
        <label className={s.slipLabel} htmlFor="g-note">
          Note (shows in their history)
        </label>
        <input id="g-note" className={s.field} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <div className={s.slipFoot}>
        <span className={s.slipHint}>Grants come out of the pool’s 10% day-by-day budget (no Telegram bonus); revokes put points back.</span>
        <button
          className={cx("btn btn-ghost btn-on-paper", mode === "revoke" && s.rejectBtn)}
          disabled={m.isPending || !address || !amount || note.length < 3}
          aria-busy={m.isPending}
        >
          {mode === "grant" ? "Grant" : "Revoke"}
        </button>
      </div>
    </form>
  );
}

type WalletStatus = {
  address: string;
  balance: number;
  forfeit: { id: string; at: number; note: string; house: number; revoked: [string, number][]; restoredAt?: number } | null;
  telegram: { handle: string; method: string; confirmed: boolean; shown: boolean } | null;
  removed: { handle: string; reason: string; at: number; cleared?: boolean } | null;
};

/**
 * Wallet tools: confirm a Telegram handle is in the Simp Cult group (then the
 * wallet may show it on the board), or forfeit a wallet's points (wrong or
 * non-member Telegram). Forfeits are logged and can be restored.
 */
function WalletTools() {
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [confirmForfeit, setConfirmForfeit] = useState(false);
  const [st, setSt] = useState<WalletStatus | null>(null);
  const valid = /^0x[0-9a-fA-F]{40}$/.test(address.trim());
  const look = useMutation({
    mutationFn: () => api<WalletStatus>(`/api/admin/points/member?address=${address.trim()}`),
    onSuccess: (r) => setSt(r),
    onError: (e) => toast.bad("Couldn’t look that up", (e as Error).message),
  });
  const act = useMutation({
    mutationFn: (action: string) => post<WalletStatus>("/api/admin/points/member", { address: address.trim(), action, note }),
    onSuccess: (r, action) => {
      setSt(r);
      setConfirmForfeit(false);
      toast.ok(
        ({
          forfeit: "Forfeited",
          restore: "Restored",
          confirm_tg: "Telegram confirmed",
          unconfirm_tg: "Confirmation removed",
          remove_tg: "Handle removed",
          undo_remove_tg: "Handle put back",
        } as Record<string, string>)[action] ?? "Done",
        `Balance now ${fmt(r.balance)}`,
      );
    },
    onError: (e) => toast.bad("That didn’t go through", (e as Error).message),
  });
  const open = st?.forfeit && !st.forfeit.restoredAt;
  return (
    <section className={cx(s.paper, s.slip)}>
      <div className={s.member}>
        <span className={s.payTitle} style={{ fontSize: 26 }}>
          Wallet tools
        </span>
      </div>
      <div className={s.inline}>
        <div style={{ flex: "1 1 320px" }}>
          <label className={s.slipLabel} htmlFor="w-addr">
            Wallet
          </label>
          <input id="w-addr" className={s.field} placeholder="0x…" value={address} onChange={(e) => (setAddress(e.target.value), setSt(null))} autoComplete="off" />
        </div>
        <button type="button" className="btn btn-ghost btn-on-paper" disabled={!valid || look.isPending} onClick={() => look.mutate()}>
          Look up
        </button>
      </div>
      {st && (
        <>
          <p className={s.slipHint} style={{ margin: "12px 0" }}>
            Balance {fmt(st.balance)} ·{" "}
            {st.telegram
              ? `Telegram @${st.telegram.handle} (${st.telegram.method}${st.telegram.confirmed ? ", confirmed" : ", not confirmed"}${st.telegram.shown ? ", shown" : ""})`
              : "no Telegram"}
            {st.removed ? ` · handle @${st.removed.handle} removed: ${st.removed.reason}` : ""}
            {open ? ` · FORFEITED ${new Date(st.forfeit!.at).toISOString().slice(0, 16).replace("T", " ")} UTC: ${st.forfeit!.note}` : st.forfeit?.restoredAt ? " · forfeit restored" : ""}
          </p>
          <div className={s.inline}>
            {st.telegram &&
              (st.telegram.confirmed ? (
                <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate("unconfirm_tg")}>
                  Remove Telegram confirmation
                </button>
              ) : (
                <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate("confirm_tg")}>
                  Confirm @{st.telegram.handle} is in the group
                </button>
              ))}
            {st.telegram && (
              <button
                type="button"
                className={cx("btn btn-ghost btn-on-paper", s.rejectBtn)}
                disabled={act.isPending || note.trim().length < 3}
                title={
                  note.trim().length < 3
                    ? "Write the reason below first (the wallet sees it)"
                    : "Takes the handle off the board and blocks this wallet from re-adding it. The wallet loses its Telegram bonus until it adds its own handle."
                }
                onClick={() => act.mutate("remove_tg")}
              >
                Remove @{st.telegram.handle}
              </button>
            )}
            {st.removed && (
              <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate("undo_remove_tg")}>
                {st.telegram ? `Unblock @${st.removed.handle}` : `Undo removal (@${st.removed.handle})`}
              </button>
            )}
            {open ? (
              <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate("restore")}>
                Restore forfeited points
              </button>
            ) : null}
          </div>
          {!open && (
            <div style={{ marginTop: 14 }}>
              <label className={s.slipLabel} htmlFor="w-note">
                Reason (for removing a handle the wallet sees it; for a forfeit it&rsquo;s kept in the log)
              </label>
              <input id="w-note" className={s.field} value={note} onChange={(e) => setNote(e.target.value)} />
              <div className={s.slipFoot}>
                <span className={s.slipHint}>
                  Takes all {fmt(st.balance)} points. This season’s earnings go back to their pools; the rest goes to the house. It can be restored.
                </span>
                {confirmForfeit ? (
                  <button type="button" className={cx("btn btn-ghost btn-on-paper", s.rejectBtn)} disabled={act.isPending || note.trim().length < 3} onClick={() => act.mutate("forfeit")}>
                    Yes, forfeit all points
                  </button>
                ) : (
                  <button type="button" className={cx("btn btn-ghost btn-on-paper", s.rejectBtn)} disabled={note.trim().length < 3} onClick={() => setConfirmForfeit(true)}>
                    Forfeit…
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function SettlePanel({ fx }: { fx: string | null }) {
  const current = seasonAt();
  const [season, setSeason] = useState(String(Math.max(1, current - 1)));
  const [force, setForce] = useState(false);
  const qc = useQueryClient();
  const snap = useQuery({
    queryKey: ["admin", "settle", season, fx],
    queryFn: () => api<{ settlement: Settlement | null; payout?: Payout | null }>(`/api/admin/points/settle?season=${Number(season)}`),
    enabled: Number(season) >= 1,
    retry: retryPolicy,
  });
  const freeze = useMutation({
    mutationFn: () => post<{ settlement: Settlement; payout: Payout }>("/api/admin/points/settle", { season: Number(season), force }),
    onSuccess: (r) => {
      toast.ok("Season frozen", r.payout.done ? "Season-end bonuses all credited" : `Credited ${r.payout.credited} of ${r.payout.total}, press again`);
      qc.invalidateQueries({ queryKey: ["admin", "settle"] });
    },
    onError: (e) => toast.bad("Freeze failed", (e as Error).message),
  });
  const st = snap.data?.settlement;
  const payout = snap.data?.payout;
  const download = () => {
    if (!st) return;
    const blob = new Blob([JSON.stringify(st, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `simp-xp-season-${st.season}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <section className={s.velvet}>
      <h2 className={s.panelTitle}>
        Settle a season
      </h2>
      <p className={s.outText} style={{ margin: "10px 0 0", fontSize: 14 }}>
        Computes the season-end bonus (90% to wallets with a claim post in the last 48h, the rest burnt) and the holding
        bonus, then freezes everything into a Merkle root for the permanent on-wallet record and credits the bonuses.
        Review pending claim posts first. One way: a frozen season never changes.
      </p>
      <div className={s.inline} style={{ marginTop: 16 }}>
        <label className={s.srOnly} htmlFor="settle-season">
          Season
        </label>
        <input
          id="settle-season"
          className={s.field}
          style={{ flex: "0 1 100px", color: "var(--d-gold-hi)", borderBottomColor: "var(--d-gold-lo)" }}
          type="number"
          min={1}
          value={season}
          onChange={(e) => setSeason(e.target.value)}
        />
        <button
          className="btn btn-ghost"
          disabled={(!!st && !!payout?.done) || freeze.isPending || Number(season) < 1}
          aria-busy={freeze.isPending}
          onClick={() => freeze.mutate()}
        >
          {st ? "Credit bonuses" : "Close season"}
        </button>
      </div>
      {Number(season) >= current && !st && (
        <label className={s.under} style={{ display: "flex", gap: 8, marginTop: 12, color: "var(--d-bad)" }}>
          <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} /> Season still running, freeze anyway (testing only: burns every 90% share whose claim post isn’t in yet, and closes the claim post)
        </label>
      )}
      {st ? (
        <div style={{ marginTop: 16 }}>
          <div className={s.engravedK}>
            {fmt(st.count)} simps · {fmt(st.total)} xp
            {st.burnt !== undefined ? ` · ${fmt(st.burnt)} burnt` : ""}
            {st.posters !== undefined ? ` · ${fmt(st.posters)} claim posts` : ""}
            {payout ? ` · bonuses credited ${payout.credited}/${payout.total}` : ""}
          </div>
          {st.drops && (
            <ul className={s.under} style={{ margin: "8px 0 0", paddingLeft: 16 }}>
              {(Object.entries(st.drops) as [BucketId, Drop][]).map(([b, d]) => (
                <li key={b}>
                  {BUCKET_LABEL[b]}: pot {fmt(d.pot)}
                  {d.instantLeftover !== undefined ? ` (+${fmt(d.instantLeftover)} unspent daily)` : ""} · paid {fmt(d.paid)} to{" "}
                  {d.recipients}/{d.wallets} · burnt {fmt(d.burnt)}
                </li>
              ))}
            </ul>
          )}
          <p className={s.mono} style={{ margin: "8px 0", fontSize: 12, overflowWrap: "anywhere", color: "var(--d-gold-hi)" }}>
            {st.root}
          </p>
          <button type="button" className={s.textBtn} onClick={download}>
            Download rows
          </button>
          <p className={s.under} style={{ margin: "8px 0 0" }}>
            onchain: setSeasonRoot({st.season}, root, {st.total})
          </p>
        </div>
      ) : (
        <p className={s.under} style={{ margin: "14px 0 0" }}>
          Not frozen yet.
        </p>
      )}
    </section>
  );
}

function Reviewed({ rows }: { rows: Submission[] }) {
  const now = useNow(30_000);
  if (!rows.length) return null;
  return (
    <section className={cx(s.paper, s.roll)}>
      <div className={s.rollHead}>
        <strong>Recently reviewed</strong>
      </div>
      <hr className={s.rule} />
      <ul className={s.lines}>
        {rows.map((x) => (
          <li key={x.id} className={s.line}>
            <span className={s.lineWhen}>{now !== null && x.reviewedAt ? timeAgo(x.reviewedAt, now) : ""}</span>
            <span className={s.lineWhat}>
              {KIND_LABEL[x.kind]} · {short(x.address)} · {x.url ?? x.title} · {x.auto ? "auto" : x.reviewedBy ? short(x.reviewedBy) : ""}
            </span>
            <span className={cx(s.lineAmt, s.lineTag)} data-s={x.status}>
              {x.status === "approved" ? `+${fmt(x.reward ?? 0)}` : "void"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
