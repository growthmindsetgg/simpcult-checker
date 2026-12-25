"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAccount, useDisconnect } from "wagmi";
import { getAddress, isAddress, stringToHex } from "viem";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "motion/react";
import {
  api,
  ApiError,
  humanError,
  useAdoptSession,
  useLogout,
  useSession,
  useVerifyBySignature,
  useVerifyByTransaction,
  SELFTX_STORAGE_KEY,
  type SelfTxChallenge,
  type SessionInfo,
} from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import { CHAIN, CHAIN_ID, CHAIN_LABEL, SITE, short } from "@/lib/config";
import { WalletList, FreeNote, SignInStatus } from "@/components/wallet/WalletModal";
import { StalledNote, STALLED_COPY } from "@/components/wallet/StalledNote";
import { useCoarsePointer } from "@/components/motion";
import { useStalled } from "@/components/wallet/useStalled";
import { Icon } from "@/components/Icon";
import { toast } from "@/components/Toast";
import { copyText } from "@/app/portal/lib";
import { signInText } from "@/app/api/auth/signInText";
import { POINTS_CONFIG } from "@/lib/points/config";

/*
 * /join
 *   1. prove the wallet is yours     connect a wallet (SIWE signature) | send a 0 MON check to yourself
 *   2. telegram (optional)           @handle for 3x points, skippable
 *   then a success screen            "you're in", telegram controls, sign out
 * Non-holders can finish too: points have categories beyond holders.
 */

type Via = "wallet" | "send";
type TgLink = { handle: string; method: "declared" | "bot"; at: number };
type TgStatus = { link: TgLink | null; bot: boolean; holder: boolean };

const CHALLENGE_KEY = SELFTX_STORAGE_KEY;
/** holds the lowercase address that skipped, so a different wallet is still offered 3x */
const SKIP_KEY = "simp:tg-skip:v2";
const HANDLE_RE = /^[A-Za-z][A-Za-z0-9_]{3,30}[A-Za-z0-9]$/;
const HASH_IN_TEXT = /0x[0-9a-fA-F]{64}/;

/* sessionStorage can throw (private mode, blocked storage): never let it break the flow */
const store = {
  get<T>(k: string): T | null {
    try {
      const v = window.sessionStorage.getItem(k);
      return v ? (JSON.parse(v) as T) : null;
    } catch {
      return null;
    }
  },
  set(k: string, v: unknown) {
    try {
      window.sessionStorage.setItem(k, JSON.stringify(v));
    } catch {}
  },
  del(k: string) {
    try {
      window.sessionStorage.removeItem(k);
    } catch {}
  },
};

function savedChallenge(): SelfTxChallenge | null {
  const c = store.get<SelfTxChallenge>(CHALLENGE_KEY);
  return c && typeof c.nonce === "string" && c.tx && c.expiresAt > Date.now() ? c : null;
}

const UNDER_BAR = "scroll-mt-[calc(88px+var(--offer-strip,0px))]";

/** a block that opened outside the window, or runs out of it (phones): its top goes right under the
 *  bar. How it scrolls, and that it jumps under reduced motion, is the page's own (globals.css) */
function bringUp(el?: HTMLElement | null) {
  if (!el) return;
  const { top, bottom } = el.getBoundingClientRect();
  if (top < parseFloat(getComputedStyle(el).scrollMarginTop) || bottom > window.innerHeight) el.scrollIntoView({ block: "start" });
}

export function JoinFlow() {
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { session, serverSession, isLoading } = useSession();
  const connected = mounted && isConnected && !!address;

  // read once on the client; only shown after mount, so hydration never sees it
  const [via, setVia] = useState<Via | null>(() => {
    if (typeof window === "undefined") return null;
    if (savedChallenge()) return "send";
    const q = new URLSearchParams(window.location.search).get("via");
    return q === "send" || q === "wallet" ? q : null;
  });
  // a "?via=send" link followed while already on /join (the wallet modal has one)
  const qVia = useSearchParams().get("via");
  const [seenVia, setSeenVia] = useState(qVia);
  if (qVia !== seenVia) {
    setSeenVia(qVia);
    if (qVia === "send" || qVia === "wallet") setVia(qVia);
  }
  const [skippedFor, setSkippedFor] = useState<string | null>(() => (typeof window === "undefined" ? null : store.get<string>(SKIP_KEY)));
  // "/join?tg=1" (the portal's "add the right handle") opens the Telegram form directly
  const [editingTg, setEditingTg] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("tg") === "1");

  const verified = mounted && !!session;
  const skipped = !!session && skippedFor === session.address.toLowerCase();
  const tg = useQuery({
    queryKey: ["telegram", session?.address ?? null],
    queryFn: () => api<TgStatus>("/api/telegram/link"),
    enabled: verified,
    staleTime: 30_000,
  });
  const link = tg.data?.link ?? null;

  const chosen: Via | null = !mounted ? null : (via ?? (connected ? "wallet" : null));
  const tgOpen = verified && (editingTg || (!tg.isLoading && !link && !skipped));
  const step = !verified ? 1 : tgOpen || tg.isLoading ? 2 : 3;

  const way = useRef<HTMLDivElement>(null);
  const pick = (v: Via) => {
    setVia(v);
    requestAnimationFrame(() => bringUp(way.current));
  };

  const skip = () => {
    const who = session?.address.toLowerCase() ?? null;
    store.set(SKIP_KEY, who);
    setSkippedFor(who);
    setEditingTg(false);
  };

  return (
    <div
      className="mt-12"
      onPointerDown={(e) => (e.currentTarget.dataset.touched = "1")}
      onKeyDown={(e) => (e.currentTarget.dataset.touched = "1")}
    >
      {step === 3 && session ? (
        <Done session={session} status={tg.data ?? null} onEditTg={() => setEditingTg(true)} />
      ) : (
        <ol className="relative space-y-4" aria-label="Join steps">
          <div className="step-track" aria-hidden>
            <motion.span
              initial={false}
              animate={{ height: `${(step - 1) * 100}%` }}
              transition={{ duration: 0.9, ease: [0.23, 1, 0.32, 1] }}
            />
          </div>

          <StepCard
            n={1}
            step={step}
            title="Prove the wallet is yours"
            summary={
              verified ? (
                <>
                  <span className="mono">{short(session!.address)}</span> ·{" "}
                  {session!.method === "siwe" ? "signed in with a signature" : "signed in with a 0 MON check"}
                </>
              ) : null
            }
          >
            <ChooseVia chosen={chosen} onPick={pick} />
            {chosen && (
              <div ref={way} className={`mt-6 ${UNDER_BAR}`}>
                {chosen === "send" ? (
                  <SendAndSet prefill={connected ? address : undefined} />
                ) : (
                  <SignIn
                    connected={connected}
                    address={address}
                    other={serverSession && !session ? serverSession : null}
                    loading={isLoading}
                    onSendInstead={() => pick("send")}
                  />
                )}
              </div>
            )}
          </StepCard>

          <StepCard
            n={2}
            step={step}
            title={tg.data && !tg.data.holder ? "Add your X" : "Add Telegram"}
            note={tg.data && !tg.data.holder ? "For Monad users, card and list holders" : "Optional, 3× points"}
            summary={link ? <>@{link.handle} · 3× on</> : skipped ? "Done" : null}
          >
            {tg.isLoading ? (
              <p className="flex items-center gap-2 text-sm text-mute">
                <Icon name="spinner" /> Checking…
              </p>
            ) : tg.data && !tg.data.holder && !link && !editingTg ? (
              <XHandleForm onDone={skip} onSkip={skip} />
            ) : (
              <TelegramForm
                current={link}
                holder={tg.data?.holder ?? false}
                onDone={() => setEditingTg(false)}
                onSkip={skip}
                editing={editingTg}
              />
            )}
          </StepCard>
        </ol>
      )}

      <SafetyAccordion />
    </div>
  );
}

/* ─── step 1: pick a path ─────────────────────────────────────────────── */
function ChooseVia({ chosen, onPick }: { chosen: Via | null; onPick: (v: Via) => void }) {
  const opt =
    "glass glass-hover flex min-h-[88px] w-full items-start gap-3 rounded-[var(--r-lg)] px-4 py-4 text-left data-[on=true]:border-[var(--gold-hi)] data-[on=true]:shadow-[inset_0_0_0_1px_var(--gold-hi),var(--shadow-1)]";
  return (
    <div className="grid gap-2.5 sm:grid-cols-2" role="group" aria-label="How to prove it">
      <button type="button" className={opt} data-on={chosen === "wallet"} aria-pressed={chosen === "wallet"} onClick={() => onPick("wallet")}>
        <Icon name="wallet" className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
        <span>
          <span className="block text-[16px] font-medium text-text">Connect a wallet</span>
          <span className="mt-1 block text-[14px] leading-snug text-dim">Sign a free message. No transaction, no gas.</span>
        </span>
      </button>
      <button type="button" className={opt} data-on={chosen === "send"} aria-pressed={chosen === "send"} onClick={() => onPick("send")}>
        <Icon name="chip" className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
        <span>
          <span className="block text-[16px] font-medium text-text">Send a 0 MON check to yourself</span>
          <span className="mt-1 block text-[14px] leading-snug text-dim">
            Nothing to connect, but your wallet needs a data field. MetaMask on a phone: connect it instead.
          </span>
        </span>
      </button>
    </div>
  );
}

/* ─── step 2a: connected wallet → SIWE (self-tx kept for wallets that can't sign) ── */
function SignIn({
  connected,
  address,
  other,
  loading,
  onSendInstead,
}: {
  connected: boolean;
  address?: `0x${string}`;
  other: SessionInfo | null;
  loading: boolean;
  onSendInstead: () => void;
}) {
  const sig = useVerifyBySignature();
  const tx = useVerifyByTransaction();
  const { disconnectAsync } = useDisconnect();
  const [cantSign, setCantSign] = useState(false);
  // a prompt the wallet never answered (dismissed, or the app was closed): offer a way out, never a forever spinner
  // the clock starts once the wallet is actually asked (not while the site fetches the one-time code)
  const sigStalled = useStalled(sig.phase === "wallet", sig.walletAt, 10000);
  const txStalled = useStalled(tx.phase === "wallet" || tx.phase === "confirm", tx.walletAt, 45000);
  const sigBusy = sig.isPending && !sigStalled;
  const txBusy = tx.isPending && !txStalled;
  const busy = sigBusy || txBusy;
  const err = sig.error ?? tx.error;

  if (!connected || !address) {
    return (
      <div className="space-y-3">
        <p className="text-[14px] text-dim">Choose your wallet. {CHAIN_LABEL} only.</p>
        <WalletList onSendInstead={onSendInstead} showSend={false} />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {other && (
        <p className="text-[14px] text-dim">
          You&rsquo;re signed in as <span className="mono text-text">{short(other.address)}</span>. Sign with{" "}
          <span className="mono text-text">{short(address)}</span> to switch.
        </p>
      )}
      {!cantSign ? (
        <>
          <p className="text-sm leading-relaxed text-dim">
            Sign a plain-text message with <span className="mono text-text">{short(address)}</span> to prove it&rsquo;s
            yours.
          </p>
          <FreeNote />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => sig.mutate()}
            disabled={busy || loading}
            aria-busy={sigBusy}
          >
            {sigBusy ? (
              <>
                <Icon name="spinner" /> {sig.phase === "wallet" ? "Check your wallet" : sig.phase === "verify" ? "Checking" : "Getting ready"}
              </>
            ) : (
              "Sign in (free)"
            )}
          </button>
          <SignInStatus sig={sig.phase} tx="idle" sigStalled={sigStalled} txStalled={false} />
          <p className="text-[14px] text-mute">
            Wallet can&rsquo;t sign messages?{" "}
            <button type="button" className="link tap" onClick={() => setCantSign(true)}>
              Send a 0 MON check instead
            </button>
          </p>
        </>
      ) : (
        <>
          <p className="text-sm leading-relaxed text-dim">
            Your wallet sends <span className="text-text">0 MON from {short(address)} to itself</span> with a one-time
            code in the data field. Only gas is spent.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" onClick={() => tx.mutate()} disabled={busy} aria-busy={txBusy}>
              {txBusy ? (
                <>
                  <Icon name="spinner" /> {tx.phase === "prep" ? "Getting ready" : tx.phase === "wallet" ? "Check your wallet" : "Waiting for Monad"}
                </>
              ) : (
                "Send the 0 MON check"
              )}
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => setCantSign(false)} disabled={busy}>
              Back to signing
            </button>
          </div>
          <SignInStatus sig="idle" tx={tx.phase} sigStalled={false} txStalled={txStalled} />
          <p className="text-[14px] text-mute">
            Prefer to send it yourself?{" "}
            <button type="button" className="link tap" onClick={onSendInstead}>
              Copy the details instead
            </button>
          </p>
        </>
      )}
      {(sigStalled || txStalled) && (
        <StalledNote
          onRetry={() => {
            sig.reset();
            tx.reset();
            if (sigStalled) sig.mutate();
            else tx.mutate();
          }}
          onStartOver={() => {
            sig.reset();
            tx.reset();
            // disconnecting also ends a WalletConnect session, so the next attempt starts clean
            void disconnectAsync().catch(() => {});
          }}
        >
          <p>{STALLED_COPY}</p>
        </StalledNote>
      )}
      {err && (
        <p role="alert" className="text-[14px] text-bad">
          {humanError(err)}
        </p>
      )}
    </div>
  );
}

/* ─── step 1b: a 0 MON check to yourself — no wallet connection at all ── */
function SendAndSet({ prefill }: { prefill?: string }) {
  const adopt = useAdoptSession();
  const ids = useId();
  const [challenge, setChallenge] = useState<SelfTxChallenge | null>(() => (typeof window === "undefined" ? null : savedChallenge()));
  const [addr, setAddr] = useState(() => challenge?.tx.from ?? prefill ?? "");
  const [hashRaw, setHashRaw] = useState("");
  const [note, setNote] = useState<{ tone: "bad" | "wait"; text: string } | null>(null);
  const remaining = useCountdown(challenge?.expiresAt ?? 0);
  const expired = !!challenge && remaining === "0:00";

  const addrTrim = addr.trim();
  const addrOk = isAddress(addrTrim, { strict: false });
  const hash = hashRaw.match(HASH_IN_TEXT)?.[0] ?? "";

  const issue = useMutation({
    mutationFn: async (): Promise<SelfTxChallenge> => {
      const you = getAddress(addrTrim);
      const c = await api<SelfTxChallenge>("/api/auth/nonce", { method: "POST", body: JSON.stringify({ address: you }) });
      // written here, not taken from the answer: the slip can only ever say "to yourself, 0 MON, this code"
      return { ...c, tx: { ...c.tx, from: you, to: you, value: "0", data: stringToHex(signInText(c.nonce)) } };
    },
    onSuccess: (c) => {
      store.set(CHALLENGE_KEY, c);
      setChallenge(c);
      setHashRaw("");
      setNote(null);
    },
  });

  // "not on Monad yet" answers in a row: after a few, the hash itself is the likelier problem
  const notYet = useRef(0);
  const verify = useMutation({
    mutationFn: () =>
      api<SessionInfo>("/api/auth/verify-tx", {
        method: "POST",
        body: JSON.stringify({ hash, nonce: challenge!.nonce, address: challenge!.tx.from }),
      }),
    onMutate: () => setNote(null),
    onSuccess: (d) => {
      notYet.current = 0;
      store.del(CHALLENGE_KEY);
      toast.ok("Signed in", `${short(d.address)} is yours`);
      adopt(d);
    },
    onError: (e) => {
      const wait = e instanceof ApiError && e.status === 409;
      notYet.current = wait ? notYet.current + 1 : 0;
      const hint = wait && notYet.current >= 3 ? ` Still nothing? Check that the hash is from ${CHAIN_LABEL}.` : "";
      setNote({ tone: wait ? "wait" : "bad", text: humanError(e) + hint });
    },
  });

  const reset = () => {
    store.del(CHALLENGE_KEY);
    setChallenge(null);
    setHashRaw("");
    setNote(null);
    issue.reset();
  };

  if (!challenge) {
    return (
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (addrOk && !issue.isPending) issue.mutate();
        }}
      >
        <p className="text-sm leading-relaxed text-dim">
          Enter the wallet you want to verify. We&rsquo;ll give you a one-time code to paste into the data field of a 0 MON
          send to yourself. Only gas is spent. No keys, no seed phrase.
        </p>
        <label htmlFor={`${ids}-addr`} className="t-label block">
          Your wallet address
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={`${ids}-addr`}
            name="address"
            className="input mono"
            placeholder="0x…"
            value={addr}
            onChange={(e) => setAddr(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            inputMode="text"
            aria-invalid={addrTrim.length > 0 && !addrOk}
            aria-describedby={`${ids}-addr-hint`}
          />
          <button
            type="submit"
            className={`btn ${addrOk ? "btn-primary" : "btn-ghost"} shrink-0`}
            disabled={!addrOk || issue.isPending}
            aria-busy={issue.isPending}
          >
            {issue.isPending ? <Icon name="spinner" /> : "Get my code"}
          </button>
        </div>
        <p id={`${ids}-addr-hint`} className={`text-[14px] ${addrTrim.length > 0 && !addrOk ? "text-bad" : "text-mute"}`}>
          {addrTrim.length > 0 && !addrOk ? "That’s not a wallet address. It’s 0x plus 40 characters." : "Your public address, the one you receive to."}
        </p>
        {issue.error && (
          <p role="alert" className="text-[14px] text-bad">
            {humanError(issue.error)}
          </p>
        )}
      </form>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-sm leading-relaxed text-dim">
        From <span className="mono text-text">{short(challenge.tx.from)}</span>, send this transaction{" "}
        <span className="text-text">to yourself</span>. Only gas is spent; nothing leaves your wallet.
      </p>

      {/* the slip: what to type into the wallet app */}
      <div className="rounded-[3px] bg-[linear-gradient(168deg,#f8efdd,var(--paper)_45%,var(--paper-2))] px-4 py-4 text-[var(--paper-ink)] shadow-[0_14px_30px_-16px_rgba(0,0,0,0.9)] sm:px-5">
        <dl className="space-y-3.5 text-[14px]">
          <SlipRow label="Network">
            {CHAIN.name} · chain ID {CHAIN_ID}
          </SlipRow>
          <SlipRow label="To (your own address)" copy={challenge.tx.to} copyLabel="Copy the to address">
            <span className="mono break-all">{challenge.tx.to}</span>
          </SlipRow>
          <SlipRow label="Amount">
            <span className="mono">0 MON</span>
          </SlipRow>
          <SlipRow label="Data (hex)" copy={challenge.tx.data} copyLabel="Copy the data">
            <span className="mono break-all">{challenge.tx.data}</span>
          </SlipRow>
        </dl>
        <p className="mt-4 border-t border-[rgba(43,19,32,0.15)] pt-3 text-[14px] leading-relaxed text-[var(--paper-ink-2)]">
          Paste the data into your wallet&rsquo;s <i>hex data</i> or <i>data</i> field. Code{" "}
          {expired ? "expired" : <>expires in <span className="mono">{remaining}</span></>}.
        </p>
      </div>

      <WalletHelp data={challenge.tx.data} />

      {expired ? (
        <div role="alert" className="space-y-3">
          <p className="text-sm text-bad">This code expired. Get a new one and send a new transaction with it.</p>
          <button type="button" className="btn btn-primary" onClick={() => issue.mutate()} disabled={issue.isPending} aria-busy={issue.isPending}>
            {issue.isPending ? <Icon name="spinner" /> : "Get a new code"}
          </button>
        </div>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (hash && !verify.isPending) verify.mutate();
          }}
        >
          <label htmlFor={`${ids}-hash`} className="t-label block">
            Sent it? Paste the transaction hash
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              id={`${ids}-hash`}
              name="tx-hash"
              className="input mono"
              placeholder="0x…"
              value={hashRaw}
              onChange={(e) => setHashRaw(e.target.value)}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              aria-invalid={hashRaw.trim().length > 0 && !hash}
              aria-describedby={`${ids}-hash-hint`}
            />
            <button
              type="submit"
              className={`btn ${hash ? "btn-primary" : "btn-ghost"} shrink-0`}
              disabled={!hash || verify.isPending}
              aria-busy={verify.isPending}
            >
              {verify.isPending ? (
                <>
                  <Icon name="spinner" /> Checking
                </>
              ) : (
                "Check transaction"
              )}
            </button>
          </div>
          <p id={`${ids}-hash-hint`} className={`text-[14px] ${hashRaw.trim().length > 0 && !hash ? "text-bad" : "text-mute"}`}>
            {hashRaw.trim().length > 0 && !hash
              ? "A hash is 0x plus 64 characters. An explorer link works too."
              : "From your wallet’s activity list or an explorer link."}
          </p>
          {note && (
            <p role="alert" className={`text-[14px] ${note.tone === "bad" ? "text-bad" : "text-warn"}`}>
              {note.text}
            </p>
          )}
        </form>
      )}

      <p className="text-[14px] text-mute">
        Wrong address?{" "}
        <button type="button" className="link tap" onClick={reset} disabled={verify.isPending}>
          Start over
        </button>{" "}
        (a transaction already sent with this code won&rsquo;t count after that).
      </p>
    </div>
  );
}

function SlipRow({ label, copy, copyLabel, children }: { label: string; copy?: string; copyLabel?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1">
      <dt className="text-[14px] font-semibold text-[var(--paper-ink-2)]">{label}</dt>
      <dd className="flex items-start justify-between gap-3 text-[var(--paper-ink)]">
        <span className="min-w-0 flex-1 pt-1.5">{children}</span>
        {copy && <CopyButton value={copy} label={copyLabel ?? `Copy ${label}`} />}
      </dd>
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  async function copy() {
    // falls back to execCommand where the async clipboard is missing (insecure origin, old in-app browser)
    if (await copyText(value)) {
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1800);
    } else {
      toast.warn("Couldn’t copy", "Select the text and copy it yourself.");
    }
  }
  return (
    <button type="button" className="btn btn-ghost btn-on-paper btn-sm shrink-0" onClick={copy} aria-label={label}>
      <Icon name={copied ? "check" : "copy"} className="h-3.5 w-3.5" />
      <span aria-hidden>{copied ? "Copied" : "Copy"}</span>
      <span className="sr-only" aria-live="polite">
        {copied ? "Copied" : ""}
      </span>
    </button>
  );
}

/*
 * "Which wallet?": where the hex data field lives. Only MetaMask is spelled out, because only its
 * steps are confirmed in official docs:
 *   https://support.metamask.io/configure/transactions/how-to-add-a-memo-to-a-transaction/
 *   ("Settings > Transactions > Show hex data", extension only; checked 2026-11-28)
 * Every other wallet gets the generic pointer until its own docs are checked.
 */
const WALLET_HELP = {
  metamask: {
    name: "MetaMask",
    steps: [
      "In the MetaMask browser extension, open Settings → Transactions and turn on Show hex data.",
      "Start a send to your own address for 0 MON.",
      "Paste the data into the Hex data field and confirm.",
    ],
    note: "MetaMask’s docs list this for the extension only. On the MetaMask phone app, connect the wallet instead.",
  },
  other: {
    name: "Another wallet",
    steps: [
      "Start a send to your own address for 0 MON.",
      "Check your wallet’s advanced send options for a field called data, hex data or input data, and paste the data there.",
    ],
    note: "No data field? Your wallet can’t send this check. Connect it instead and sign a free message.",
  },
} as const;

function WalletHelp({ data }: { data: string }) {
  const [w, setW] = useState<keyof typeof WALLET_HELP>("metamask");
  const coarse = useCoarsePointer();
  const help = WALLET_HELP[w];
  return (
    <div className="glass px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[15px] font-medium text-text">Which wallet?</p>
        <div className="segment pointer-coarse:[&>button]:h-11" role="group" aria-label="Which wallet">
          {(Object.keys(WALLET_HELP) as (keyof typeof WALLET_HELP)[]).map((k) => (
            <button key={k} type="button" data-active={w === k} aria-pressed={w === k} onClick={() => setW(k)}>
              {WALLET_HELP[k].name}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <ol className="list-decimal space-y-1.5 pl-5 text-[14px] leading-relaxed text-dim marker:text-mute">
            {help.steps.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
          <p className="mt-2 text-[14px] leading-relaxed text-mute">{help.note}</p>
        </div>
        {/* desktop → phone: scan the data instead of retyping it (no QR on the phone itself) */}
        {!coarse && <QrData value={data} />}
      </div>
    </div>
  );
}

type QrModules = { size: number; get(row: number, col: number): number | boolean };

/**
 * The data as a QR code. `qrcode` is already in node_modules (a WalletConnect dependency) and is
 * loaded on demand, on desktop only, so it costs nothing anywhere else. Drawn as one SVG path:
 * no data: URL, no innerHTML, nothing for the CSP to allow.
 */
function QrData({ value }: { value: string }) {
  const [qr, setQr] = useState<{ value: string; d: string; size: number } | null>(null);
  useEffect(() => {
    let live = true;
    import("qrcode")
      .then((m) => {
        // CommonJS: the bundler hands it over as the default export
        const create = (m.create ?? (m as unknown as { default: typeof m }).default.create) as typeof m.create;
        const modules: QrModules = create(value, { errorCorrectionLevel: "M" }).modules;
        let d = "";
        for (let y = 0; y < modules.size; y++)
          for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
        if (live) setQr({ value, d, size: modules.size });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [value]);
  if (!qr || qr.value !== value) return null;
  const q = 4; // quiet zone, in modules (the QR spec's minimum)
  return (
    <figure className="shrink-0 text-center">
      <svg
        viewBox={`${-q} ${-q} ${qr.size + q * 2} ${qr.size + q * 2}`}
        className="h-32 w-32 rounded-[4px] bg-[var(--paper-hi)]"
        shapeRendering="crispEdges"
        role="img"
        aria-label="QR code of the data"
      >
        <path d={qr.d} fill="var(--paper-ink)" />
      </svg>
      <figcaption className="mt-1.5 max-w-32 text-[13px] leading-snug text-mute">Scan with your phone to copy the data there.</figcaption>
    </figure>
  );
}

function useCountdown(expiresAt: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  if (!expiresAt) return "—";
  const secs = Math.max(0, Math.floor((expiresAt - now) / 1000));
  return `${Math.floor(secs / 60)}:${(secs % 60).toString().padStart(2, "0")}`;
}

/* ─── step 3: telegram, optional, declared by default ─────────────────── */
function TelegramForm({
  current,
  holder,
  editing,
  onDone,
  onSkip,
}: {
  current: TgLink | null;
  holder: boolean;
  editing: boolean;
  onDone: () => void;
  onSkip: () => void;
}) {
  const qc = useQueryClient();
  const ids = useId();
  const [raw, setRaw] = useState(current?.handle ?? "");
  const [mine, setMine] = useState(false);
  const handle = raw.trim().replace(/^@/, "");
  const valid = HANDLE_RE.test(handle);

  const save = useMutation({
    mutationFn: (asked: string) => api<{ link: TgLink }>("/api/telegram/link", { method: "POST", body: JSON.stringify({ handle: asked }) }),
    onSuccess: (d) => {
      toast.ok("Telegram added", `@${d.link.handle} · 3× on every activity`);
      qc.invalidateQueries({ queryKey: ["telegram"] });
      onDone();
    },
  });
  // somebody else typed this name in without proving it: its owner can still get it through the bot
  const taken = save.error instanceof ApiError && save.error.takeOver && save.variables === handle;
  const prove = useMutation({
    mutationFn: () => api<{ url: string }>("/api/telegram/verify", { method: "POST", body: JSON.stringify({ handle }) }),
    onSuccess: (d) => {
      window.open(d.url, "_blank", "noopener,noreferrer");
    },
  });

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && mine && !save.isPending) save.mutate(handle);
      }}
    >
      <p className="text-sm leading-relaxed text-dim">
        Add your Telegram for <span className="text-text">3× points on every activity</span>.
        {holder ? " Holders also use it for the holders’ chat." : ""} It&rsquo;s optional, and you can add it later.{" "}
        <span className="text-text">Your username becomes your name on the site</span>, on the leaderboard and in the live
        arena. You can switch to your X name or your wallet address in your profile.
      </p>
      <div role="note" className="rounded-lg border border-[var(--bad,#e5484d)]/40 bg-[var(--bad,#e5484d)]/10 p-3 text-[14px] leading-relaxed text-text">
        <b>Use your real username.</b> If the username is wrong, or isn&rsquo;t a member of the Simp Cult Telegram group, this
        wallet loses <b>all</b> of its points.
        {holder ? (
          <>
            {" "}
            Hold a Simp Cult NFT but not in the group yet? Message a founder, <span className="mono">@0xlive2own</span> or{" "}
            <span className="mono">@cryptodurgesh</span>, to get in first.
          </>
        ) : null}
      </div>
      <label htmlFor={`${ids}-tg`} className="t-label block">
        Telegram username
      </label>
      <input
        id={`${ids}-tg`}
        name="telegram-username"
        className="input mono"
        placeholder="@yourhandle"
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        aria-invalid={handle.length > 0 && !valid}
        aria-describedby={`${ids}-tg-hint`}
      />
      <p id={`${ids}-tg-hint`} className={`text-[14px] ${handle.length > 0 && !valid ? "text-bad" : "text-mute"}`}>
        {handle.length > 0 && !valid
          ? "5–32 letters, digits or _, starting with a letter and not ending with _."
          : "The @name in your Telegram settings."}
      </p>
      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-text">
        <input
          type="checkbox"
          className="h-5 w-5 shrink-0 accent-[var(--gold)]"
          checked={mine}
          onChange={(e) => setMine(e.target.checked)}
        />
        <span>This is my Telegram account</span>
      </label>
      {save.error && (
        <p role="alert" className="text-[14px] text-bad">
          {humanError(save.error)}
        </p>
      )}
      {taken && (
        <div className="space-y-2">
          <p className="text-[14px] leading-relaxed text-dim">
            Is it your account? Prove it with our bot: open it with that Telegram account and confirm. Then come back here.
          </p>
          <button type="button" className="btn btn-ghost" disabled={prove.isPending} aria-busy={prove.isPending} onClick={() => prove.mutate()}>
            <Icon name="telegram" className="h-4 w-4" /> Prove it with the bot
          </button>
          {prove.error && (
            <p role="alert" className="text-[14px] text-bad">
              {humanError(prove.error)}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="submit"
          className={valid && mine ? "btn btn-primary" : "btn btn-ghost"}
          disabled={!valid || !mine || save.isPending}
          aria-busy={save.isPending}
        >
          {save.isPending ? (
            <Icon name="spinner" />
          ) : (
            <>
              <Icon name="telegram" className="h-4 w-4" /> {current ? "Save username" : "Add Telegram"}
            </>
          )}
        </button>
        {editing && current ? (
          <button type="button" className="btn btn-ghost" onClick={onDone} disabled={save.isPending}>
            Cancel
          </button>
        ) : (
          <button type="button" className="btn btn-ghost" onClick={onSkip} disabled={save.isPending}>
            Skip for now
          </button>
        )}
      </div>
    </form>
  );
}

/* ─── step 2 for non-holders: X username + "I don't hold a Simp" ─────────── */
const X_RE = /^[A-Za-z0-9_]{1,15}$/;
function XHandleForm({ onDone, onSkip }: { onDone: () => void; onSkip: () => void }) {
  const ids = useId();
  const [raw, setRaw] = useState("");
  const [noNft, setNoNft] = useState(false);
  const handle = raw
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?(x|twitter)\.com\//i, "")
    .replace(/^@/, "");
  const valid = X_RE.test(handle);
  const save = useMutation({
    mutationFn: () => api<{ handle: string; code?: string }>("/api/points/x-handle", { method: "POST", body: JSON.stringify({ handle, noNft: true }) }),
    onSuccess: (d) => {
      toast.ok("X username saved", `@${d.handle}. Post your code from it on the portal to verify.`);
      onDone();
    },
  });
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid && noNft && !save.isPending) save.mutate();
      }}
    >
      <p className="text-sm leading-relaxed text-dim">
        Are you part of the Monad community onchain (50+ transactions), or do you hold a Monad card or one of the listed
        NFTs or memecoins (the list is on the{" "}
        <Link href="/portal" className="link">
          points page
        </Link>
        )? Add your X (Twitter) username. No Telegram
        needed. Once it&rsquo;s verified, <span className="text-text">it becomes your name on the site</span>; you can switch
        to your wallet address in your profile.
      </p>
      <label htmlFor={`${ids}-x`} className="t-label block">
        X username
      </label>
      <input
        id={`${ids}-x`}
        name="x-username"
        className="input mono"
        placeholder="@yourhandle"
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        aria-invalid={handle.length > 0 && !valid}
        aria-describedby={`${ids}-x-hint`}
      />
      <p id={`${ids}-x-hint`} className={`text-[14px] ${handle.length > 0 && !valid ? "text-bad" : "text-mute"}`}>
        {handle.length > 0 && !valid ? "Up to 15 letters, digits or _." : "You verify it on the portal by posting a short code from it."}
      </p>
      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-text">
        <input type="checkbox" className="h-5 w-5 shrink-0 accent-[var(--gold)]" checked={noNft} onChange={(e) => setNoNft(e.target.checked)} />
        <span>I don&rsquo;t hold any Simp Cult NFT</span>
      </label>
      {save.error && (
        <p role="alert" className="text-[14px] text-bad">
          {humanError(save.error)}
        </p>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <button
          type="submit"
          className={valid && noNft ? "btn btn-primary" : "btn btn-ghost"}
          disabled={!valid || !noNft || save.isPending}
          aria-busy={save.isPending}
        >
          {save.isPending ? <Icon name="spinner" /> : "Save X username"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onSkip} disabled={save.isPending}>
          Skip for now
        </button>
      </div>
    </form>
  );
}

/* ─── success screen ──────────────────────────────────────────────────── */
function Done({ session, status, onEditTg }: { session: SessionInfo; status: TgStatus | null; onEditTg: () => void }) {
  const qc = useQueryClient();
  const logout = useLogout();
  const link = status?.link ?? null;
  const holder = session.balance > 0;
  const heading = useRef<HTMLHeadingElement>(null);
  // arriving here from the steps: move focus to the news (never on a plain page load)
  useEffect(() => {
    const h = heading.current;
    const box = h?.closest<HTMLElement>("[data-touched]");
    if (h && box && (document.activeElement === document.body || box.contains(document.activeElement))) {
      h.focus({ preventScroll: true });
      bringUp(h.closest("section"));
    }
  }, []);

  const remove = useMutation({
    mutationFn: () => api("/api/telegram/link", { method: "DELETE" }),
    onSuccess: () => {
      toast.info("Telegram removed", "The 3× bonus is off until you add it again.");
      qc.invalidateQueries({ queryKey: ["telegram"] });
    },
    onError: (e) => toast.bad("Couldn’t remove it", humanError(e)),
  });
  const botVerify = useMutation({
    mutationFn: () => api<{ url: string }>("/api/telegram/verify", { method: "POST" }),
    onSuccess: (d) => {
      window.open(d.url, "_blank", "noopener,noreferrer");
    },
  });

  return (
    <section className={`glass space-y-5 p-5 sm:p-7 ${UNDER_BAR}`} aria-labelledby="join-done">
      <div className="grid h-12 w-12 place-items-center rounded-full border-2 border-gold text-gold-hi shadow-[inset_0_0_0_4px_var(--ink-2),inset_0_0_0_5px_var(--gold-lo)]" aria-hidden>
        <Icon name="check" className="h-5 w-5" />
      </div>
      <div className="space-y-2">
        <h2 id="join-done" ref={heading} tabIndex={-1} className="t-h2 outline-none">
          You&rsquo;re in.
        </h2>
        <p className="text-base text-dim">
          {holder
            ? `New here? Your welcome points arrive after ${POINTS_CONFIG.welcome.holdMinutes} minutes of holding.`
            : "See in the portal if your wallet can earn this season."}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="pill pill-ok">
          Signed in · <span className="mono">{short(session.address)}</span>
        </span>
        <span className={`pill ${holder ? "pill-simp" : ""}`}>
          {holder ? `Holder · ${session.balance} NFT${session.balance === 1 ? "" : "s"}` : "No Simp Cult NFT"}
        </span>
        {link && <span className="pill pill-ok">Telegram 3×</span>}
      </div>

      <div className="space-y-2 text-sm text-dim">
        {link ? (
          <>
            <p>
              Telegram: <span className="mono text-text">@{link.handle}</span>
              {link.method === "bot" ? " · verified with the bot" : ""}. 3× is on for every activity.
            </p>
            <p className="flex flex-wrap gap-x-4 gap-y-1 text-[14px]">
              <button type="button" className="link tap" onClick={onEditTg}>
                Change username
              </button>
              <button type="button" className="link tap" onClick={() => remove.mutate()} disabled={remove.isPending}>
                {remove.isPending ? "Removing…" : "Remove"}
              </button>
            </p>
            {status?.bot && holder && link.method === "declared" && (
              <div className="pt-2">
                <p className="text-[14px]">Want the holders&rsquo; chat? Confirm @{link.handle} with our bot for a one-time invite.</p>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm mt-2"
                  onClick={() => botVerify.mutate()}
                  disabled={botVerify.isPending}
                  aria-busy={botVerify.isPending}
                >
                  {botVerify.isPending ? <Icon name="spinner" /> : <><Icon name="telegram" className="h-4 w-4" /> Verify with the bot</>}
                </button>
                {botVerify.data && (
                  <p className="mt-2 text-[14px]">
                    Didn&rsquo;t open?{" "}
                    <a className="link tap" href={botVerify.data.url} target="_blank" rel="noreferrer">
                      Open Telegram
                    </a>
                    . The code works once, for 10 minutes, from @{link.handle}.
                  </p>
                )}
                {botVerify.error && (
                  <p role="alert" className="mt-2 text-[14px] text-bad">
                    {humanError(botVerify.error)}
                  </p>
                )}
              </div>
            )}
          </>
        ) : (
          <p>
            No Telegram yet.{" "}
            <button type="button" className="link tap" onClick={onEditTg}>
              Add it for 3× points
            </button>
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <Link href="/portal" className="btn btn-primary btn-lg">
          Go to my points
        </Link>
        <button type="button" className="min-h-11 px-1 text-[14px] text-mute hover:text-text" onClick={() => logout.mutate()} disabled={logout.isPending}>
          Sign out
        </button>
      </div>
    </section>
  );
}

/* ─── "how this stays safe" accordion ─────────────────────────────────── */
function SafetyAccordion() {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-10">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between rounded-[var(--r-lg)] border border-line px-4 py-3.5 text-left text-sm text-dim transition-colors hover:border-line-strong hover:text-text"
        aria-expanded={open}
        aria-controls={id}
      >
        <span className="flex items-center gap-2">
          <Icon name="shield" className="h-4 w-4 text-gold" /> How this stays safe
        </span>
        <span className={`text-gold transition-transform duration-200 ${open ? "rotate-45" : ""}`} aria-hidden>
          +
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="overflow-hidden"
          >
            <ul className="glass mt-3 list-disc space-y-2 px-7 py-4 text-[14px] leading-relaxed text-dim marker:text-mute">
              <li>
                <b className="text-text">Signing in never asks for an approval.</b> The one place that does is a swap at the
                Dirol ATM, for exactly the amount you type. The other transactions here are sPoints you buy, DAO votes and
                proposals, and your own 0 MON check.
              </li>
              <li>
                <b className="text-text">One chain.</b> Monad ({CHAIN_ID}) only. Nothing here asks you to switch.
              </li>
              <li>
                <b className="text-text">Readable signatures.</b> The sign-in message names {SITE.domain}, your address and a
                one-time code that expires in 5 minutes.
              </li>
              <li>
                <b className="text-text">One-time codes.</b> Each code works once, and only in the browser that asked for
                it. A 0 MON check code lasts 15 minutes.
              </li>
              <li>
                <b className="text-text">Telegram is optional.</b> Your username earns 3×. Holders&rsquo; chat invites are
                single-use and holders are re-checked once a day.
              </li>
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ─── step card ───────────────────────────────────────────────────────── */
function StepCard({
  n,
  step,
  title,
  note,
  summary,
  children,
}: {
  n: number;
  step: number;
  title: string;
  /** a quiet aside after the title, e.g. "optional" */
  note?: string;
  /** one line shown under a finished step */
  summary?: React.ReactNode;
  children: React.ReactNode;
}) {
  const active = step === n;
  const done = step > n;
  const heading = useRef<HTMLHeadingElement>(null);
  const prev = useRef(step);
  // move focus to the step that just opened, so keyboard and screen-reader
  // users aren't left on a button that disappeared. only after they've used the
  // flow and focus was in it (never on load, when the session simply arrives)
  useEffect(() => {
    const h = heading.current;
    const box = h?.closest<HTMLElement>("[data-touched]");
    const focus = document.activeElement;
    const opened = prev.current !== step && active;
    prev.current = step;
    if (!opened || !h || !box || !(focus === document.body || box.contains(focus))) return;
    h.focus({ preventScroll: true });
    // once this card has grown and the one above has folded (0.25 s below)
    const grown = setTimeout(() => bringUp(h.closest("li")), 280);
    return () => clearTimeout(grown);
  }, [step, active]);

  return (
    <li
      className={`relative ${UNDER_BAR} rounded-[var(--r-lg)] p-5 sm:p-6 ${active ? "glass pulse-neon" : "border border-line"}`}
      aria-current={active ? "step" : undefined}
    >
      <div className="flex items-center gap-3">
        <span
          className={`mono relative z-10 grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold transition-colors ${
            done
              ? "bg-ok/15 text-ok ring-1 ring-ok/40"
              : active
                ? "bg-gold text-ink shadow-[0_0_14px_rgb(var(--gold-rgb)/0.5)]"
                : "bg-bg-2 text-mute ring-1 ring-line-strong"
          }`}
          aria-hidden
        >
          {done ? <Icon name="check" className="h-3.5 w-3.5" /> : n}
        </span>
        <h2 ref={heading} tabIndex={-1} className={`t-h3 text-[19px] outline-none ${!active && !done ? "!text-mute" : ""}`}>
          <span className="sr-only">Step {n}: </span>
          {title}
          {note && <span className="ml-2 font-sans text-[14px] font-normal not-italic tracking-normal text-mute">· {note}</span>}
          {done && <span className="sr-only"> (done)</span>}
        </h2>
      </div>
      {done && summary && <div className="mt-2 pl-10 text-[14px] text-dim">{summary}</div>}
      <AnimatePresence initial={false}>
        {active && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="overflow-hidden"
          >
            {/* the indent lines content up with the title on wide screens; phones get the full width */}
            <div className="mt-4 pl-0 sm:pl-10">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}
