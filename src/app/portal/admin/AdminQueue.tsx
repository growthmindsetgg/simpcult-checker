"use client";

import { BUG_REWARD } from "@/lib/points/bugRules";
import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { WalletButton } from "@/components/wallet/WalletButton";
import { AdReview } from "@/components/billboard/AdReview";
import { toast } from "@/components/Toast";
import { useSession } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import { short } from "@/lib/config";
import { POINTS_CONFIG, seasonAt, type BucketId, type PoolId } from "@/lib/points/config";
import {
  adminError,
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
import { PrizesTab, usePrizes } from "./PrizesTab";
import { UsageAlert, UsageStopped, UsageTab, useUsage } from "./UsageTab";
import { UsersTab } from "./UsersTab";
import u from "./usage.module.css";

type Queue = {
  /** alpha only: X posts are checked and paid by the machine */
  pending: Submission[];
  /** X slips still pending from before auto-checking (2026-11-28) */
  legacy?: Submission[];
  reviewed: Submission[];
  rewards: Record<SubmissionKind, { default: number; min: number; max: number }>;
  /** how this browser got in */
  via?: "wallet" | "password";
};

type Stats = {
  overview: {
    season: number;
    pools: { pool: PoolId; budget: number; emitted: number }[];
    house: { out: number; in: number };
    /** sPoints sold, and the Points given with them (an older server doesn't say) */
    shop?: { sPoints: number; points: number };
    simps: number;
  };
  seasonBudget: number;
  lastHoldingRun: null | { day: string; owners: number; tokensCounted: number; snapshotsTaken: number; errors: string[] };
  snapshots: { index: number; scheduledAt: number; takenAt: number; tokens: number; missing: number }[];
  persistent: boolean;
  /** how many NFTs there are (an older server doesn't say) */
  nftSupply?: number;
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

const TABS = [
  { id: "reviews", label: "Reviews" },
  { id: "prizes", label: "Prizes" },
  { id: "adverts", label: "Adverts" },
  { id: "users", label: "Users" },
  { id: "usage", label: "Usage" },
  { id: "wallets", label: "Wallets and bonuses" },
  { id: "season", label: "Season" },
] as const;
type Tab = (typeof TABS)[number]["id"];
const TAB_IDS = TABS.map((t) => t.id);

const MODES = ["grant", "revoke"] as const;
const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function AdminQueue() {
  const mounted = useMounted();
  const fx = useFixture();
  const real = useSession();
  const address = fx ? fixtureSession(fx).address : (real.session?.address ?? null);
  const queue = useQuery({
    queryKey: ["admin", "queue", fx, address],
    queryFn: () => api<Queue>("/api/admin/points/queue"),
    // signed in with the admin password there is no wallet: the server says who gets in
    enabled: mounted && (!fx || !!address),
    retry: retryPolicy,
  });
  const qc = useQueryClient();
  const leave = useMutation({
    mutationFn: () => api("/api/admin/login", { method: "DELETE" }),
    onSuccess: () => qc.resetQueries({ queryKey: ["admin"] }),
    onError: (e) => toast.bad("Couldn’t sign out", (e as Error).message),
  });
  const [tab, setTab] = useState<Tab>("reviews");
  const usage = useUsage(fx, !!queue.data || isWarming(queue.error));
  const prizes = usePrizes(fx, !!queue.data);
  const prizesWaiting = prizes.data?.weeks.filter((w) => w.status === "waiting" || w.status === "paying").length ?? 0;
  const waiting = (queue.data?.pending.length ?? 0) + (queue.data?.legacy?.length ?? 0);
  const forbidden = queue.error instanceof ApiError && (queue.error.status === 403 || queue.error.status === 401);

  return (
    <div className={s.desk}>
      <header className={s.mast}>
        <div>
          <h1 className={s.mastTitle}>Admin</h1>
          <p className={s.mastLead}>Reviews, weekly prizes, users, bonuses, database usage and season close.</p>
        </div>
        <span style={{ display: "inline-flex", flexWrap: "wrap", gap: 12 }}>
          {queue.data?.via === "password" && !forbidden && (
            <button type="button" className="btn btn-ghost" disabled={leave.isPending} onClick={() => leave.mutate()}>
              Sign out of admin
            </button>
          )}
          <Link className="btn btn-ghost" href={`/portal${fx ? `?fixture=${fx}` : ""}`}>
            Back to points
          </Link>
        </span>
      </header>

      {!mounted ? null : isWarming(queue.error) ? (
        usage.data?.stopped ? (
          <UsageStopped view={usage.data} />
        ) : (
          <WarmingUp />
        )
      ) : forbidden || (fx && !address) ? (
        <SignIn
          note={
            !address
              ? null
              : (queue.error as ApiError | null)?.code === "siwe_required"
                ? "To use your wallet here, sign out and verify by signing."
                : `${short(address)} isn’t on the admin list (POINTS_ADMINS).`
          }
        />
      ) : queue.isLoading ? (
        <section className={cx(s.paper, s.printing)} aria-busy="true">
          <span>Loading reviews…</span>
          <span className={s.printingLine} style={{ width: "80%" }} />
          <span className={s.printingLine} style={{ width: "60%" }} />
        </section>
      ) : queue.data ? (
        <div className={s.adminGrid}>
          <div className={u.tabs} role="tablist" aria-label="Admin sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`admin-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls="admin-panel"
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => rovingKeyDown(e, TAB_IDS, tab, setTab, (id) => `admin-${id}`)}
              >
                {t.label}
                {t.id === "reviews" && waiting > 0 ? <i>{waiting}</i> : null}
                {t.id === "prizes" && prizesWaiting > 0 ? <i>{prizesWaiting}</i> : null}
              </button>
            ))}
          </div>
          {tab !== "usage" && <UsageAlert view={usage.data} onOpen={() => setTab("usage")} />}
          <div id="admin-panel" role="tabpanel" aria-labelledby={`admin-${tab}`} className={s.adminGrid}>
            {tab === "reviews" && (
              <>
                <Pending q={queue.data} />
                <Reviewed rows={queue.data.reviewed} />
              </>
            )}
            {tab === "prizes" && <PrizesTab q={prizes} />}
            {tab === "adverts" && <AdReview endpoint="/api/admin/billboard" />}
            {tab === "users" && <UsersTab fx={fx} />}
            {tab === "usage" && <UsageTab q={usage} />}
            {tab === "wallets" && (
              <>
                <WalletTools />
                <GrantForm />
              </>
            )}
            {tab === "season" && (
              <>
                <StatsPanel fx={fx} />
                <SettlePanel fx={fx} />
              </>
            )}
          </div>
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

function SignIn({ note }: { note: string | null }) {
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const enter = useMutation({
    mutationFn: () => post("/api/admin/login", { password }),
    onSuccess: () => qc.resetQueries({ queryKey: ["admin"] }),
  });
  return (
    <section className={s.velvet}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (password && !enter.isPending) enter.mutate();
        }}
      >
        <label className={s.panelTitle} htmlFor="admin-password">
          Admin password
        </label>
        {/* lets a password manager file it under a name */}
        <input type="text" name="username" autoComplete="username" value="simpcult-admin" readOnly hidden />
        <div className={s.inline} style={{ marginTop: 16 }}>
          <input
            id="admin-password"
            type="password"
            autoComplete="current-password"
            className={u.input}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={enter.isError}
            aria-describedby="admin-password-error"
          />
          <button type="submit" className="btn btn-primary" disabled={!password || enter.isPending} aria-busy={enter.isPending}>
            Open admin
          </button>
        </div>
        <p id="admin-password-error" role="alert" className={s.outText} style={{ margin: "12px 0 0", minHeight: "1.5em", color: "var(--d-bad)" }}>
          {enter.isError ? (enter.error as Error).message : ""}
        </p>
      </form>
      <p className={s.outText} style={{ margin: "12px 0 16px" }}>
        {note ?? "Or sign in with an admin wallet."}
      </p>
      <WalletButton variant="quiet" />
    </section>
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
          {d.overview.shop && stat("sPoints sold", fmt(d.overview.shop.sPoints))}
          {d.overview.shop && stat("Points given with sPoints", fmt(d.overview.shop.points))}
          {stat(
            "Last holding run",
            d.lastHoldingRun ? `${d.lastHoldingRun.tokensCounted} NFT holding days` : "Not today",
          )}
        </div>
      )}
      {!!d?.nftSupply && d.snapshots.length > 0 && (
        <ul className={s.under} style={{ margin: "12px 0 0", paddingLeft: 16 }}>
          {d.snapshots.map((x) => (
            <li key={x.index} style={x.tokens < d.nftSupply! ? { color: "var(--d-bad)" } : undefined}>
              Surprise check {x.index + 1}, {utcMinute(x.takenAt)}: {fmt(x.tokens)} of {fmt(d.nftSupply!)} NFTs read
              {x.tokens < d.nftSupply! ? ". Incomplete: wallets may have been struck by mistake." : ""}
            </li>
          ))}
        </ul>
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
          Waiting for review
        </h2>
        <span className="t-label">{q.pending.length} waiting</span>
      </div>
      <p className={s.standNote} style={{ marginBottom: 14 }}>
        X posts are checked and paid automatically, so only alpha and bug reports wait here. A bug report pays a flat {fmt(BUG_REWARD)}. To give a wallet 2× for a post, use Wallets and bonuses.
      </p>
      {q.pending.length === 0 ? (
        <p className={s.boardEmpty}>Nothing to review right now.</p>
      ) : (
        <ul className={s.queue}>
          {q.pending.map((x) => (
            <PendingSlip key={x.id} sub={x} bounds={x.kind === "bug" ? BUG_BOUNDS : q.rewards[x.kind]} now={now} />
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

const BUG_BOUNDS = { default: BUG_REWARD, min: BUG_REWARD, max: BUG_REWARD };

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
  const [double, setDouble] = useState(false);
  const isBug = sub.kind === "bug"; // a flat reward, and its link stays text: a stranger typed it
  const canDouble = sub.kind !== "season_post" && !isBug;
  const review = useMutation({
    mutationFn: (action: "approve" | "reject") =>
      post("/api/admin/points/review", {
        id: sub.id,
        action,
        note: note || undefined,
        ...(action === "approve" ? { amount: Number(amount), ...(double ? { double: true } : {}) } : {}),
      }),
    onSuccess: (_, action) => {
      toast.ok(action === "approve" ? (double ? "Approved at 2×" : "Approved") : "Declined");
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
                {isBug ? (
                  <span className={s.mono} style={{ userSelect: "all" }}>
                    {p}
                  </span>
                ) : (
                  <a href={p} target="_blank" rel="noreferrer nofollow" className={s.proofLink}>
                    {p}
                  </a>
                )}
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
          readOnly={isBug}
        />
        <label className={s.srOnly} htmlFor={`note-${sub.id}`}>
          Note to the member
        </label>
        <input
          id={`note-${sub.id}`}
          className={s.field}
          placeholder="Note (optional, they see it)"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {canDouble && (
          <label className={u.double}>
            <input type="checkbox" checked={double} onChange={(e) => setDouble(e.target.checked)} /> Count 2×
          </label>
        )}
        <button className="btn btn-ghost btn-on-paper" disabled={review.isPending} onClick={() => review.mutate("approve")}>
          {double ? "Approve at 2×" : "Approve"}
        </button>
        <button className={cx(s.inkBtn, s.rejectBtn)} disabled={review.isPending} onClick={() => review.mutate("reject")}>
          Decline
        </button>
      </div>
      <span className={s.slipHint} hidden={isBug}>
        Range {fmt(bounds.min)}–{fmt(bounds.max)} ({shares(bounds.min)}–{shares(bounds.max)} shares)
        {Number(amount) > 0 ? `. This pays ${shares(Number(amount) * (double ? 2 : 1))} share${Number(amount) * (double ? 2 : 1) === 1000 ? "" : "s"}${double ? " (2×, never on top of a simp day’s 2×)" : ""}` : ""}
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
  const [double, setDouble] = useState(false);
  const twice = double && mode === "grant";
  const [refId, setRefId] = useState(newRef);
  const m = useMutation({
    mutationFn: () => post<{ balance: number }>("/api/admin/points/grant", { address, amount: Number(amount), bucket, note, mode, refId, ...(twice ? { double: true } : {}) }),
    onSuccess: (r) => {
      toast.ok(mode === "grant" ? "Granted" : "Revoked", `New balance ${fmt(r.balance)}`);
      setAmount("");
      setNote("");
      setDouble(false);
      setRefId(newRef());
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e) => toast.bad("That didn’t go through", adminError(e)),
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
        <span className={s.payTitle}>
          Grant or remove points
        </span>
        <span className={s.rollSwitch} role="tablist" aria-label="Grant or remove" style={{ margin: 0 }}>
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
              {x === "grant" ? "Grant" : "Remove"}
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
        <span className={s.slipHint}>Grants come out of the pool’s daily budget, with no Telegram bonus. Removed points go back to the pool.</span>
        {mode === "grant" && (
          <label className={u.double}>
            <input type="checkbox" checked={double} onChange={(e) => setDouble(e.target.checked)} /> Count 2×
            {double && Number(amount) > 0 ? ` (${fmt(Number(amount) * 2)} points)` : ""}
          </label>
        )}
        <button
          className={cx("btn btn-ghost btn-on-paper", mode === "revoke" && s.rejectBtn)}
          disabled={m.isPending || !address || !amount || note.length < 3}
          aria-busy={m.isPending}
        >
          {mode === "grant" ? "Grant" : "Remove"}
        </button>
      </div>
    </form>
  );
}

const utcMinute = (t: number) => `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** what a season's surprise checks say about a wallet */
type Strike = {
  season: number;
  struck: boolean;
  settled: boolean;
  missed: { index: number; takenAt: number; tokens: number }[];
  changed: { action: "clear" | "undo_clear"; at: number; by: string } | null;
};

type WalletStatus = {
  address: string;
  balance: number;
  sPoints?: number;
  forfeit: { id: string; at: number; note: string; house: number; revoked: [string, number][]; restoredAt?: number } | null;
  telegram: { handle: string; method: string; confirmed: boolean; shown: boolean } | null;
  removed: { handle: string; reason: string; at: number; cleared?: boolean } | null;
  /** today's 2×, if it's on */
  double?: { by: "post" | "admin"; at: number; note: string | null } | null;
  strikes?: Strike[];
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
    mutationFn: ({ action, season }: { action: string; season?: number }) =>
      post<WalletStatus>("/api/admin/points/member", { address: address.trim(), action, note, ...(season ? { season } : {}) }),
    onSuccess: (r, { action }) => {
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
          double_day: "2× is on until 00:00 UTC",
          undo_double_day: "2× taken back",
          clear_strike: "Off the struck list",
          undo_clear_strike: "Back on the struck list",
        } as Record<string, string>)[action] ?? "Done",
        `Balance now ${fmt(r.balance)}`,
      );
    },
    onError: (e) => toast.bad("That didn’t go through", adminError(e)),
  });
  const open = st?.forfeit && !st.forfeit.restoredAt;
  return (
    <section className={cx(s.paper, s.slip)}>
      <div className={s.member}>
        <span className={s.payTitle}>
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
            Balance {fmt(st.balance)}
            {st.sPoints ? ` · ${fmt(st.sPoints)} sPoints` : ""} ·{" "}
            {st.telegram
              ? `Telegram @${st.telegram.handle} (${st.telegram.method}${st.telegram.confirmed ? ", confirmed" : ", not confirmed"}${st.telegram.shown ? ", shown" : ""})`
              : "no Telegram"}
            {st.removed ? ` · handle @${st.removed.handle} removed: ${st.removed.reason}` : ""}
            {open ? ` · FORFEITED ${new Date(st.forfeit!.at).toISOString().slice(0, 16).replace("T", " ")} UTC: ${st.forfeit!.note}` : st.forfeit?.restoredAt ? " · forfeit restored" : ""}
          </p>
          <p className={s.slipHint} style={{ margin: "0 0 12px" }}>
            {st.double
              ? `2× today: on, ${st.double.by === "admin" ? `given by an admin${st.double.note ? ` (${st.double.note})` : ""}` : "switched on by their own X post"}. Ends 00:00 UTC.`
              : "2× today: off. Write the reason below, then switch it on: check-ins, posts and alpha count 2× until 00:00 UTC. Points already paid don’t change."}
          </p>
          <div className={s.inline}>
            {!st.double ? (
              <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending || note.trim().length < 3} onClick={() => act.mutate({ action: "double_day" })}>
                Give 2× today
              </button>
            ) : st.double.by === "admin" ? (
              <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate({ action: "undo_double_day" })}>
                Take back 2×
              </button>
            ) : null}
            {st.telegram &&
              (st.telegram.confirmed ? (
                <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate({ action: "unconfirm_tg" })}>
                  Remove Telegram confirmation
                </button>
              ) : (
                <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate({ action: "confirm_tg" })}>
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
                onClick={() => act.mutate({ action: "remove_tg" })}
              >
                Remove @{st.telegram.handle}
              </button>
            )}
            {st.removed && (
              <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate({ action: "undo_remove_tg" })}>
                {st.telegram ? `Unblock @${st.removed.handle}` : `Undo removal (@${st.removed.handle})`}
              </button>
            )}
            {open ? (
              <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate({ action: "restore" })}>
                Restore forfeited points
              </button>
            ) : null}
          </div>
          {st.strikes
            ?.filter((x) => x.struck || x.changed)
            .map((x) => (
              <div key={x.season} style={{ marginTop: 14 }}>
                {x.missed.map((m) => (
                  <p key={m.index} className={s.slipHint} style={{ margin: "0 0 6px" }}>
                    Struck in season {x.season}: no NFT found at surprise check {m.index + 1} on {utcMinute(m.takenAt)} ({fmt(m.tokens)} of {POINTS_CONFIG.holding.nftSupply} NFTs read).
                  </p>
                ))}
                {x.changed && (
                  <p className={s.slipHint} style={{ margin: "0 0 6px" }}>
                    {x.changed.action === "clear" ? "Taken off the struck list" : "Put back on the struck list"} on {utcMinute(x.changed.at)} by{" "}
                    {x.changed.by.startsWith("0x") ? short(x.changed.by) : "the admin password"}.
                  </p>
                )}
                {!x.settled && x.struck && (
                  <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate({ action: "clear_strike", season: x.season })}>
                    Take off the struck list
                  </button>
                )}
                {!x.settled && !x.struck && x.changed?.action === "clear" && (
                  <button type="button" className="btn btn-ghost btn-on-paper" disabled={act.isPending} onClick={() => act.mutate({ action: "undo_clear_strike", season: x.season })}>
                    Put back on the list
                  </button>
                )}
              </div>
            ))}
          {!open && (
            <div style={{ marginTop: 14 }}>
              <label className={s.slipLabel} htmlFor="w-note">
                Reason (needed for 2×, removing a handle and forfeits; the wallet sees it when a handle is removed)
              </label>
              <input id="w-note" className={s.field} value={note} onChange={(e) => setNote(e.target.value)} />
              <div className={s.slipFoot}>
                <span className={s.slipHint}>
                  Takes all {fmt(st.balance)} points. This season’s earnings go back to their pools; the rest goes to the house. It can be restored.
                </span>
                {confirmForfeit ? (
                  <button type="button" className={cx("btn btn-ghost btn-on-paper", s.rejectBtn)} disabled={act.isPending || note.trim().length < 3} onClick={() => act.mutate({ action: "forfeit" })}>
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
  /** the server's words when weekly prizes of the season still wait, and the season they're about */
  const [open, setOpen] = useState<{ season: string; text: string } | null>(null);
  const [without, setWithout] = useState(false);
  const qc = useQueryClient();
  const snap = useQuery({
    queryKey: ["admin", "settle", season, fx],
    queryFn: () => api<{ settlement: Settlement | null; payout?: Payout | null }>(`/api/admin/points/settle?season=${Number(season)}`),
    enabled: Number(season) >= 1,
    retry: retryPolicy,
  });
  const waits = open?.season === season ? open : null;
  const freeze = useMutation({
    mutationFn: () => post<{ settlement: Settlement; payout: Payout }>("/api/admin/points/settle", { season: Number(season), ...(waits && without ? { evenWithOpenPrizes: true } : {}) }),
    onSuccess: (r) => {
      setOpen(null);
      toast.ok("Season frozen", r.payout.done ? "Season-end bonuses all credited" : `Credited ${r.payout.credited} of ${r.payout.total}, press again`);
      qc.invalidateQueries({ queryKey: ["admin", "settle"] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === "open_prizes") {
        setWithout(false);
        setOpen({ season, text: e.message });
      } else toast.bad("The season wasn’t closed", adminError(e));
    },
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
          disabled={(!!st && !!payout?.done) || freeze.isPending || Number(season) < 1 || (!st && (Number(season) >= current || (!!waits && !without)))}
          aria-busy={freeze.isPending}
          onClick={() => freeze.mutate()}
        >
          {st ? "Credit bonuses" : "Close season"}
        </button>
      </div>
      {Number(season) >= current && !st && <p className={s.standNote}>This season is still running. You can close it when it’s over.</p>}
      {waits && !st && (
        <div role="alert" style={{ marginTop: 12 }}>
          <p className={s.outText} style={{ margin: 0, fontSize: 15 }}>
            {waits.text}
          </p>
          <label className={s.under} style={{ display: "flex", gap: 8, marginTop: 8, color: "var(--d-bad)" }}>
            <input type="checkbox" checked={without} onChange={(e) => setWithout(e.target.checked)} /> Close the season without these prizes. You can still approve them later, but they won’t be in this season’s final record.
          </label>
        </div>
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
              {KIND_LABEL[x.kind]} · {short(x.address)} · {x.url ?? x.title} · {x.auto ? "auto" : x.reviewedBy?.startsWith("0x") ? short(x.reviewedBy) : (x.reviewedBy ?? "")}
            </span>
            <span className={cx(s.lineAmt, s.lineTag)} data-s={x.status}>
              {x.status === "approved" ? `+${fmt(x.reward ?? 0)}${x.double ? " · 2×" : ""}` : "declined"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
