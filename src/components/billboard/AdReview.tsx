"use client";

import { useId, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/Toast";
import type { Review } from "@/lib/billboard/ads";
import { REASON_MAX, hostOf, isPunycode, type Ad } from "@/lib/billboard/rules";
import { explorerAddress, explorerTx, short } from "@/lib/config";
import { api, humanError } from "@/lib/useSession";
import s from "./review.module.css";
import { PRICE, atTime, exactMon, onDay } from "./words";

const STRAY = {
  twice: "Second payment for an advert that was already paid for.",
  lost: "Payment whose advert is gone.",
  short: `Payment of less than the price (${PRICE}).`,
};

type Act = { id: string; action: "approve" | "refuse" | "returned"; reason?: string };

/** who decided: an admin's wallet, or whoever had the shared password; older adverts don't say */
const by = (who?: string) => (!who ? "" : who === "password" ? " with the shared password" : ` by ${short(who)}`);
const REASONS = ["It reads like a scam.", "It promises profit.", "It pretends to be someone else.", "Hateful or adult content.", "The link doesn’t match the line."];

/**
 * The adverts, for the admin page: read what was paid for, put it up or refuse it, take a running one
 * down, and note when a refused one's MON was sent back. Nothing here moves MON. `endpoint` is for a
 * page whose sign-in is only sent to its own part of the site (the admin password's cookie).
 */
export function AdReview({ endpoint = "/api/billboard/admin" }: { endpoint?: string }) {
  const qc = useQueryClient();
  const key = ["admin", "billboard", endpoint];
  const q = useQuery({ queryKey: key, queryFn: () => api<Review>(endpoint), staleTime: 30_000 });
  const act = useMutation({
    mutationFn: (b: Act) => api<{ ad: Ad }>(endpoint, { method: "POST", body: JSON.stringify(b) }),
    onSuccess: ({ ad }, b) => toast.ok(b.action === "approve" ? "It’s on the board" : b.action === "refuse" ? "Refused" : "Noted", b.action === "refuse" && ad.paid ? `Send ${exactMon(ad.paid.wei)} back by hand.` : undefined),
    onError: (e) => toast.bad("That didn’t work", humanError(e)),
    // after a failure too: another admin may have decided it first
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  if (q.error)
    return (
      <p className={s.bad} role="alert">
        {humanError(q.error)}{" "}
        <button type="button" className="btn btn-ghost" onClick={() => q.refetch()}>
          Try again
        </button>
      </p>
    );
  if (!q.data) return <p aria-busy="true">Loading adverts…</p>;
  const { waiting, live, done, spots } = q.data;
  const shared = { act: act.mutate, busy: act.isPending };
  return (
    <div className={s.review}>
      <section>
        <h2 className="t-h2">Waiting for review</h2>
        <p className={s.small}>
          {spots.free} of {spots.total} spots free. Open the link and read the line before you approve. The days start when you do, and the board can take 15 minutes to catch up.
        </p>
        {waiting.length ? (
          <ul className={s.list}>
            {waiting.map((ad) => (
              <Row key={ad.id} ad={ad} canRefuse {...shared}>
                {!ad.orphan && (
                  <button type="button" className="btn btn-primary" disabled={act.isPending} onClick={() => act.mutate({ id: ad.id, action: "approve" })} aria-label={`Approve: ${ad.text}`}>
                    Approve
                  </button>
                )}
              </Row>
            ))}
          </ul>
        ) : (
          <p className={s.small}>Nothing is waiting.</p>
        )}
      </section>
      <section>
        <h2 className="t-h2">On the board</h2>
        {live.length ? (
          <ul className={s.list}>
            {live.map((ad) => (
              <Row key={ad.id} ad={ad} canRefuse {...shared} />
            ))}
          </ul>
        ) : (
          <p className={s.small}>No adverts are running.</p>
        )}
      </section>
      {done.length > 0 && (
        <section>
          <h2 className="t-h2">Finished and refused</h2>
          <ul className={s.list}>
            {done.map((ad) => (
              <Row key={ad.id} ad={ad} {...shared} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Row({ ad, act, busy, canRefuse, children }: { ad: Ad; act(b: Act): void; busy: boolean; /** waiting, or running */ canRefuse?: boolean; children?: ReactNode }) {
  const id = useId();
  const [refusing, setRefusing] = useState(false);
  const [reason, setReason] = useState("");
  const owed = ad.state === "refused" && !ad.returnedAt;
  return (
    <li className={s.row} data-owed={owed || undefined}>
      <div className={s.what}>
        {ad.orphan && <p className={s.warn}>{STRAY[ad.orphan]} Refuse it and send the MON back.</p>}
        {ad.text && <p className={s.line}>{ad.text}</p>}
        {ad.link && (
          <p className={s.link}>
            <a className="link" href={ad.link} target="_blank" rel="nofollow noopener noreferrer">
              {ad.link}
            </a>
          </p>
        )}
        {ad.link && isPunycode(ad.link) && <p className={s.warn}>The site name uses special letters ({hostOf(ad.link)}). Check that it isn’t copying another site.</p>}
        {ad.paid && (
          <p className={s.small}>
            {exactMon(ad.paid.wei)} from{" "}
            <a className="link" href={explorerAddress(ad.paid.wallet)} target="_blank" rel="noopener noreferrer">
              {short(ad.paid.wallet)}
            </a>{" "}
            on {atTime(ad.paid.at)}.{" "}
            <a className="link" href={explorerTx(ad.paid.tx)} target="_blank" rel="noopener noreferrer">
              See the payment
            </a>
          </p>
        )}
        {ad.state === "live" && (
          <p className={s.small}>
            From {atTime(ad.startsAt!)} to {atTime(ad.endsAt!)}.{ad.approvedBy && ` Approved${by(ad.approvedBy)}.`}
          </p>
        )}
        {ad.state === "refused" && (
          <p className={s.small}>
            Refused on {onDay(ad.decidedAt!)}{by(ad.refusedBy)}: {ad.reason}
          </p>
        )}
        {owed && ad.paid && <p className={s.warn}>Send {exactMon(ad.paid.wei)} back to {ad.paid.wallet}, then mark it here.</p>}
        {ad.returnedAt && <p className={s.small}>MON sent back on {onDay(ad.returnedAt)}{by(ad.returnedBy)}.</p>}
      </div>
      <div className={s.buttons}>
        {children}
        {canRefuse && !refusing && (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setRefusing(true)} aria-label={`${ad.state === "live" ? "Take down" : "Refuse"}: ${ad.text}`}>
            {ad.state === "live" ? "Take down" : "Refuse"}
          </button>
        )}
        {owed && (
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act({ id: ad.id, action: "returned" })}>
            I sent the MON back
          </button>
        )}
      </div>
      {refusing && (
        <form
          className={s.refuse}
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim()) act({ id: ad.id, action: "refuse", reason });
          }}
        >
          <label className="t-label" htmlFor={id}>
            Reason (the buyer sees it)
          </label>
          <input id={id} className="input" list={`${id}-list`} maxLength={REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" autoFocus />
          <datalist id={`${id}-list`}>
            {REASONS.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
          <div className={s.buttons}>
            <button type="submit" className="btn btn-primary" disabled={busy || !reason.trim()}>
              {ad.state === "live" ? "Take it down" : "Refuse it"}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setRefusing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </li>
  );
}
