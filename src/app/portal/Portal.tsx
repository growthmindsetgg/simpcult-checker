"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAccount, useDisconnect } from "wagmi";
import { useQuery } from "@tanstack/react-query";
import { toast } from "@/components/Toast";
import { SignInStatus, WalletModal } from "@/components/wallet/WalletModal";
import { StalledNote, STALLED_COPY } from "@/components/wallet/StalledNote";
import { useStalled } from "@/components/wallet/useStalled";
import { humanError, useSession, useVerifyBySignature } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import { seasonAt } from "@/lib/points/config";
import { api, fmt, isWarming, retryPolicy, useNow, type Me, type SeasonInfo, type SubmissionKind } from "./lib";
import { FIXTURES_ENABLED, FIXTURE_NAMES, fixtureSession, useFixture } from "./fixtures";
import {
  Board,
  Fold,
  goTo,
  Jammed,
  Mast,
  OutBoard,
  Paytable,
  Printing,
  NameAsk,
  ProfileCard,
  ReceiptRoll,
  SeasonMachine,
  seasonDayLabel,
  SignInCard,
  SlipDesk,
  slipTabs,
  Standing,
  TodayBoard,
  useLastSeen,
  WarmingUp,
  YourStatus,
} from "./parts";
import { BugReport } from "./BugReport";
import { BUG_REWARD } from "@/lib/points/bugRules";
import s from "./portal.module.css";

/**
 * The points desk. Which view shows:
 *   loading   → quest cards being printed (a guest never waits for the season: the config knows it)
 *   warming   → the API says storage / sign-in isn't configured (503)
 *   signedout → no wallet: "sign in to start earning" (wallet modal)
 *   signin    → wallet, no session: the same card, a free signature
 *   jammed    → /me failed
 *   desk      → Today (three quests + one points line), the post box, then
 *               everything else folded away
 * The one pink key is the first quest still to do.
 */
export function Portal() {
  const mounted = useMounted();
  const fx = useFixture();
  const wallet = useAccount();
  const real = useSession();
  const fs = fx ? fixtureSession(fx) : null;
  const sig = useVerifyBySignature();
  const { disconnectAsync } = useDisconnect();
  // a signature prompt the wallet never answered: a way out instead of a forever spinner
  const sigStalled = useStalled(sig.phase === "wallet", sig.walletAt, 10000);
  const [walletOpen, setWalletOpen] = useState(false);
  const [slipTab, setSlipTab] = useState<SubmissionKind | null>(null);
  const now = useNow(60_000);
  // folds are only drawn after mounting, so the window can be asked how wide it is
  const [wide] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 900px)").matches);

  // signed in = a connected wallet OR a valid server session: "send and set"
  // (self-transaction) users never connect a wallet here. useSession drops the
  // session only when a *different* wallet is connected.
  const connected = fs ? fs.connected : wallet.isConnected || !!real.session;
  const address = fs ? (fs.signedIn ? fs.address : null) : (real.session?.address ?? null);
  const sessionLoading = fs ? false : real.isLoading;

  const season = useQuery({
    queryKey: ["points", "season", fx],
    queryFn: () => api<SeasonInfo>("/api/points/season"),
    // five minutes normally; sooner while the site is on its saved copy, to notice it is back
    refetchInterval: (q) => (q.state.data?.copyAt || q.state.error ? 60_000 : 300_000),
    retry: retryPolicy,
  });
  const seasonWarming = isWarming(season.error);
  // answered from the saved copy: the boards can be shown, but nobody can sign in, check in or play
  const paused = seasonWarming || !!season.data?.copyAt;
  const me = useQuery({
    queryKey: ["points", "me", fx],
    queryFn: () => api<Me>("/api/points/me"),
    enabled: mounted && !!address && !paused,
    // the costliest read on the site: coming back to the tab reuses it for a minute (check-ins,
    // posts and the other actions refresh it themselves)
    staleTime: 60_000,
    retry: retryPolicy,
  });
  const warming = paused || isWarming(me.error);
  const last = useLastSeen(address, me.data);

  const view: "loading" | "warming" | "signedout" | "signin" | "jammed" | "desk" =
    !mounted || sessionLoading
      ? "loading"
      : warming
        ? "warming"
        : !connected
          ? "signedout"
          : !address
            ? "signin"
            : season.isLoading || me.isLoading
              ? "loading"
              : me.error || !me.data
                ? "jammed"
                : "desk";

  const n = season.data?.season ?? Math.max(1, seasonAt());
  const live = season.data ? season.data.live : seasonAt() >= 1;
  const m = view === "desk" ? me.data : undefined;

  const sign = () =>
    sig.mutate(undefined, {
      onError: (e) => toast.bad("Signature didn’t go through", humanError(e)),
    });
  const signIn = view === "signin" ? sign : () => setWalletOpen(true);
  // under the button: "check your wallet" once it's asked, then a way out if it never answers
  const signStatus =
    view === "signin" ? (
      <>
        <SignInStatus sig={sig.phase} tx="idle" sigStalled={sigStalled} txStalled={false} />
        {sigStalled && (
          <StalledNote
            onRetry={() => {
              sig.reset();
              sign();
            }}
            onStartOver={() => {
              sig.reset();
              // disconnecting also ends a WalletConnect session, so the next attempt starts clean
              void disconnectAsync().catch(() => {});
            }}
          >
            <p>{STALLED_COPY}</p>
          </StalledNote>
        )}
      </>
    ) : null;

  // a quest's button: pick that tab in the post box, then take the eye (and focus) there
  const openSlip = (kind: SubmissionKind) => {
    setSlipTab(kind);
    requestAnimationFrame(() => goTo("submit", `tab-${kind}`));
  };

  // /portal#leaderboard (the menu's Leaderboard link): the board renders after the page's data,
  // so the browser's own jump to the anchor misses it; scroll there once it's on the page
  const jumped = useRef(false);
  const boardShown = view !== "loading";
  useEffect(() => {
    if (jumped.current || !boardShown || window.location.hash !== "#leaderboard") return;
    jumped.current = true;
    requestAnimationFrame(() => goTo("leaderboard"));
  }, [boardShown]);

  const myRank = m?.rank;
  const pending = m ? m.submissions.filter((x) => x.status === "pending").length : 0;

  const leaderboard = (
    <Fold
      id="leaderboard"
      title="Leaderboard"
      defaultOpen
      peek={myRank?.rank ? `You’re #${myRank.rank}` : season.data ? `${fmt(season.data.simps)} earning` : undefined}
    >
      <Board me={address} myName={m?.name?.shown} myRank={myRank} warming={seasonWarming} onSignIn={address ? undefined : signIn} />
    </Fold>
  );
  // on two columns it fills the empty half: beside the guests' board, or under a member's folds
  // as long as there is no post box there
  const gauge = (
    <Fold id="season-gauge" defaultOpen={wide && (!m || m.category === "none" || !m.profile.ready)} title="Season progress" peek={seasonDayLabel(season.data, now)}>
      <SeasonMachine info={season.data} warming={seasonWarming} />
    </Fold>
  );
  const howItWorks = (
    <>
      <Fold id="report-bug" title="Report a bug" peek={`Earn ${fmt(BUG_REWARD)} SIMP Points`}>
        <BugReport signedIn={view === "desk"} onSignIn={signIn} />
      </Fold>
      <Fold id="how-points-work" title="How points work" peek="Shares, pots and seasons">
        <Paytable />
      </Fold>
    </>
  );

  return (
    <div className={s.desk}>
      {FIXTURES_ENABLED && <DevFixtures current={fx} />}
      <Mast info={season.data} me={m} member={view === "loading" && !!address} />

      {view === "loading" && <Printing label={mounted ? "Loading your quests" : "Loading"} />}
      {view === "warming" && <WarmingUp last={last} />}
      {(view === "signedout" || view === "signin") && (
        <SignInCard variant={view} closed={!live} pending={sig.isPending && !sigStalled} onSignIn={signIn} status={signStatus} />
      )}
      {view === "jammed" && (
        <Jammed message={(me.error as Error)?.message ?? "Try again in a moment."} onRetry={() => me.refetch()} />
      )}

      {view === "desk" && m ? (
        <>
          {m.category === "none" ? <OutBoard me={m} /> : <TodayBoard me={m} live={live} season={n} onOpen={openSlip} />}
          <NameAsk me={m} />
          <YourStatus me={m} />
          <div className={s.lower}>
            <div className={s.lowerCol}>
              {m.category !== "none" && slipTabs(m).length > 0 && (
                <SlipDesk me={m} picked={slipTab} onPick={setSlipTab} />
              )}
              <Fold id="history" title="History" peek={pending ? `${pending} in review` : "Points and submissions"}>
                <ReceiptRoll me={m} />
              </Fold>
              {m.profile.ready && (
                <Fold id="profile" title="Your profile" peek={m.profile.x ? `@${m.profile.x.handle} · verified` : undefined}>
                  <ProfileCard me={m} />
                </Fold>
              )}
              {gauge}
            </div>
            <div className={s.lowerCol}>
              <Fold
                id="your-season"
                title="Your season"
                peek={m.rank.rank ? `Rank #${m.rank.rank} · ${fmt(m.rank.points)} points` : `${fmt(m.rank.points)} points this season`}
              >
                <Standing me={m} info={season.data} />
              </Fold>
              {leaderboard}
            </div>
          </div>
          {howItWorks}
        </>
      ) : (
        boardShown && (
          <>
            <div className={s.lower}>
              <div className={s.lowerCol}>{leaderboard}</div>
              <div className={s.lowerCol}>{gauge}</div>
            </div>
            {howItWorks}
          </>
        )
      )}

      {m?.admin && (
        <div>
          <Link className="btn btn-ghost" href={`/portal/admin${fx ? `?fixture=${fx}` : ""}`}>
            Admin
          </Link>
        </div>
      )}
      {view === "signedout" && <WalletModal open={walletOpen} onClose={() => setWalletOpen(false)} />}
    </div>
  );
}

function DevFixtures({ current }: { current: string | null }) {
  return (
    <nav className={s.devbar} aria-label="dev fixtures">
      <span>Dev fixtures:</span>
      <a href="?" aria-current={!current}>
        live
      </a>
      {FIXTURE_NAMES.map((f) => (
        <a key={f} href={`?fixture=${f}`} aria-current={current === f}>
          {f}
        </a>
      ))}
    </nav>
  );
}
