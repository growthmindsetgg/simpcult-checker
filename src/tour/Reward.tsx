"use client";
/**
 * "I followed, add my points" on the cards of the offices and the founders.
 *
 * The site can't see who follows whom on X, so nothing here says a follow was checked: it asks, the
 * person answers, and the server pays once per X account (src/lib/points/follow.ts). When the server
 * can't say how things stand, the whole block stays away and the card keeps its links.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { WalletModal } from "@/components/wallet/WalletModal";
import { ApiError, api, humanError, useSession } from "@/lib/useSession";
import type { Reward as Offer } from "./data";
import s from "./tour.module.css";

type State = { signedIn: boolean; xLinked: boolean; done: string[] };
const whole = new Intl.NumberFormat("en-US");

export function Reward({ offer, account }: { offer: Offer; account: string }) {
  const qc = useQueryClient();
  const { session } = useSession();
  const key = ["points", "follow", session?.address ?? "out"];
  const state = useQuery({ queryKey: key, queryFn: () => api<State>("/api/points/follow"), staleTime: 60_000, retry: 1 });
  const [signIn, setSignIn] = useState(false);
  const claim = useMutation({
    mutationFn: () => api<{ paid: number }>("/api/points/follow", { method: "POST", body: JSON.stringify({ target: offer.target }) }),
    onSuccess: () => {
      qc.setQueryData<State>(key, (d) => d && { ...d, done: [...new Set([...d.done, offer.target])] });
      void qc.invalidateQueries({ queryKey: ["points", "me"] });
    },
    onError: (e) => {
      // signed out or unlinked since the card opened: ask again, so the right button shows
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) void state.refetch();
    },
  });

  if (state.isError) return null;
  const points = `${whole.format(offer.points)} SIMP Points`;
  const d = state.data;
  let body;
  if (!d)
    body = (
      <button type="button" className="btn btn-ghost w-full" disabled>
        Looking up your points
      </button>
    );
  else if (d.done.includes(offer.target))
    body = (
      <p className={s.rewardDone}>
        {claim.data?.paid ? `Done. ${points} added.` : "You already have these points."}
      </p>
    );
  else if (!d.signedIn)
    body = (
      <button type="button" className="btn btn-ghost w-full" onClick={() => setSignIn(true)}>
        Sign in to get your points
      </button>
    );
  else if (!d.xLinked)
    body = (
      <Link href="/join" className="btn btn-ghost w-full">
        Link your X account first
      </Link>
    );
  else
    body = (
      <button type="button" className="btn btn-ghost w-full" onClick={() => claim.mutate()} disabled={claim.isPending} aria-busy={claim.isPending}>
        {claim.isPending ? "Adding your points" : "I followed, add my points"}
      </button>
    );
  return (
    <div className={s.reward}>
      <p className={s.rewardHead}>
        <b>{points}</b> for following {account} on X
      </p>
      <div aria-live="polite">
        {body}
        {claim.isError && <p className={s.rewardError}>{humanError(claim.error)}</p>}
      </div>
      <p className={s.rewardNote}>Once per X account. We can&rsquo;t see follows on X, so we take your word for it.</p>
      <WalletModal open={signIn} onClose={() => setSignIn(false)} />
    </div>
  );
}
