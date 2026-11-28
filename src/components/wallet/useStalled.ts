"use client";

import { useEffect, useState } from "react";

/**
 * true once a wallet request has been pending for a while with nothing back: a prompt the wallet
 * dismissed without answering never rejects, so the button would spin forever.
 *
 * Stalls after `after` ms, or 4 s after the page comes back into view while still pending (mobile
 * wallet hand-offs always go hidden → visible mid-request, so not at once), or straight away when
 * the page is restored from the back/forward cache (the request it was waiting on is gone).
 *
 * `run` identifies the pending episode (a mutation's submittedAt), so a new attempt starts unstalled.
 */
export function useStalled(pending: boolean, run: number, after = 20000): boolean {
  const [stalledRun, setStalledRun] = useState<number | null>(null);
  useEffect(() => {
    if (!pending) return;
    const fire = () => setStalledRun(run);
    const timer = window.setTimeout(fire, after);
    let back = 0;
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(back);
      back = window.setTimeout(fire, 4000);
    };
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) fire();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onShow);
    return () => {
      clearTimeout(timer);
      clearTimeout(back);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onShow);
    };
  }, [pending, run, after]);
  return pending && stalledRun === run;
}
