"use client";
/** "Report a bug": what happened, where, and a link if there is one. Paid after someone checks it. */
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/components/Toast";
import { BUG_DAY_MAX, BUG_OPEN_MAX, BUG_REWARD, BUG_WHAT, BUG_WHERE } from "@/lib/points/bugRules";
import { fmt, post } from "./lib";
import s from "./portal.module.css";

export function BugReport({ signedIn, onSignIn }: { signedIn: boolean; onSignIn: () => void }) {
  const qc = useQueryClient();
  const [what, setWhat] = useState("");
  const [where, setWhere] = useState("");
  const [link, setLink] = useState("");
  const send = useMutation({
    mutationFn: () => post("/api/points/bug", { what, where, link: link || undefined }),
    onSuccess: () => {
      toast.ok("Report sent", "It’s paid after someone has checked it.");
      setWhat("");
      setWhere("");
      setLink("");
      void qc.invalidateQueries({ queryKey: ["points", "me"] });
    },
    onError: (e) => toast.bad("Report not sent", (e as Error).message),
  });
  return (
    <div className={s.velvet}>
      <p className={s.standNote}>
        Found something broken? A real bug earns {fmt(BUG_REWARD)} SIMP Points, paid once, after someone on the team has checked it. Up to{" "}
        {BUG_DAY_MAX} reports a day and {BUG_OPEN_MAX} waiting at a time.
      </p>
      <p className={s.standNote}>
        <b>A security problem?</b> Send it here only, and don’t post it anywhere public.
      </p>
      {!signedIn ? (
        <button type="button" className="btn btn-ghost" onClick={onSignIn}>
          Sign in to report
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            send.mutate();
          }}
          className={`${s.paper} ${s.slip}`}
          style={{ display: "grid", gap: 10, marginTop: 12 }}
        >
          <label className="t-label" style={{ color: "inherit" }} htmlFor="bug-where">
            Where
          </label>
          <input id="bug-where" className={s.field} value={where} onChange={(e) => setWhere(e.target.value)} placeholder="Roulette, on my phone" minLength={BUG_WHERE.min} maxLength={BUG_WHERE.max} required />
          <label className="t-label" style={{ color: "inherit" }} htmlFor="bug-what">
            What happened
          </label>
          <textarea id="bug-what" className={s.field} value={what} onChange={(e) => setWhat(e.target.value)} rows={4} minLength={BUG_WHAT.min} maxLength={BUG_WHAT.max} required />
          <label className="t-label" style={{ color: "inherit" }} htmlFor="bug-link">
            Link (optional)
          </label>
          <input id="bug-link" className={s.field} type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" maxLength={500} />
          <button type="submit" className="btn btn-ghost" disabled={send.isPending}>
            {send.isPending ? "Sending…" : "Send report"}
          </button>
        </form>
      )}
    </div>
  );
}
