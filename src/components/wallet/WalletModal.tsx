"use client";

import { useEffect, useEffectEvent, useId, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAccount, useConnect, useConnectors, useDisconnect, useSwitchChain, type Connector } from "wagmi";
import { motion } from "motion/react";
import { CHAIN, CHAIN_ID, CHAIN_LABEL, short, explorerAddress, LINKS, SITE } from "@/lib/config";
import {
  useSession,
  useVerifyBySignature,
  useVerifyByTransaction,
  useLogout,
  humanError,
  isPendingRequestError,
  PENDING_REQUEST_MSG,
  type SignInPhase,
} from "@/lib/useSession";
import { enableWalletConnect } from "@/lib/wagmi";
import { Icon } from "../Icon";
import { ModalShell, useCoarsePointer } from "../motion";
import { toast } from "../Toast";
import { StalledNote, WalletWaiting, STALLED_COPY, WAITING_COPY } from "./StalledNote";
import { useStalled } from "./useStalled";

/** "connect": only a connected wallet is wanted (a swap), so no steps, no 0 MON check, nothing to sign */
export type WalletIntent = "signin" | "connect";
const TITLE: Record<WalletIntent, string> = { signin: "Sign in with your wallet", connect: "Connect a wallet" };

export function WalletModal({ open, onClose, intent = "signin" }: { open: boolean; onClose: () => void; intent?: WalletIntent }) {
  return (
    <ModalShell open={open} onClose={onClose} sheet label={TITLE[intent]}>
      <Body onClose={onClose} intent={intent} />
    </ModalShell>
  );
}

function Body({ onClose, intent }: { onClose: () => void; intent: WalletIntent }) {
  const { address, isConnected, chainId, connector } = useAccount();
  const { session } = useSession();
  const [connecting, setConnecting] = useState(false);
  // opened to connect: done as soon as a wallet is, on the right chain
  const [toConnect] = useState(intent === "connect" && !isConnected);
  const wrongChain = isConnected && chainId !== CHAIN_ID;
  const connected = toConnect && isConnected && !wrongChain;
  const finish = useEffectEvent(onClose);
  useEffect(() => {
    if (connected) finish();
  }, [connected]);

  if (toConnect) return wrongChain ? <WrongChain /> : <Connect onClose={onClose} intent="connect" />;

  // signed in with a 0 MON check, no wallet connected here
  if ((!isConnected || !address) && session && !connecting) {
    return (
      <>
        <StepIndicator step={3} />
        <Verify address={session.address} connectorName="No wallet connected" onClose={onClose} onConnect={() => setConnecting(true)} />
      </>
    );
  }

  const step = !isConnected || !address ? 1 : chainId !== CHAIN_ID ? 1 : session ? 3 : 2;
  return (
    <>
      <StepIndicator step={step} />
      {step === 1 && (!isConnected || !address ? <Connect onClose={onClose} intent="signin" /> : <WrongChain />)}
      {step >= 2 && address && (
        <Verify
          address={address}
          connectorName={connector ? connectorLabel(connector.id, connector.name, connector.type) : undefined}
          onClose={onClose}
        />
      )}
    </>
  );
}

/* "Injected" is wagmi's word, not a person's: name it for what it is */
function connectorLabel(id: string, name: string, type?: string) {
  if (type === "walletConnect") return "WalletConnect";
  return id === "injected" ? "Browser wallet" : name;
}

/* ── indicator: choose wallet → sign → done ─────────────────── */
function StepIndicator({ step }: { step: 1 | 2 | 3 }) {
  const labels = ["Choose wallet", "Sign (free)"];
  return (
    <ol className="mb-6 flex items-center gap-2 text-[14px] font-medium text-mute" aria-label="Progress">
      {labels.map((label, i) => {
        const idx = (i + 1) as 1 | 2;
        const active = step === idx;
        const done = step > idx;
        return (
          <li key={label} className="flex items-center gap-2" aria-current={active ? "step" : undefined}>
            <span
              className={`mono grid h-6 w-6 shrink-0 place-items-center rounded-full !text-[13px] font-semibold transition-colors ${
                done ? "bg-ok/15 text-ok ring-1 ring-ok/40" : active ? "bg-gold text-ink" : "text-mute ring-1 ring-line-strong"
              }`}
              aria-hidden
            >
              {done ? <Icon name="check" className="h-3 w-3" /> : idx}
            </span>
            <span className={done || active ? "text-text" : ""}>
              {label}
              {done && <span className="sr-only"> (done)</span>}
            </span>
            {i < labels.length - 1 && <span className="mx-1 h-px w-6 bg-line-strong" aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}

/* ── step 1: pick a wallet ─────────────────────────────────── */
const WC_MISSING = /dynamically imported module|cannot find module|ethereum-provider|is not a function/i;

/** a WalletConnect attempt that didn't finish: the next one clears its half-made session/pairing first */
let wcDirty = false;

type Eip1193 = { request(args: { method: string }): Promise<unknown> };

function Connect({ onClose, intent }: { onClose: () => void; intent: WalletIntent }) {
  return (
    <>
      <Header title={TITLE[intent]} sub={`${CHAIN_LABEL} only.`} />
      <div className="mt-6">
        <WalletList onClose={onClose} intent={intent} showSend={intent === "signin"} />
      </div>
      <SafetyToggle intent={intent} />
    </>
  );
}

const GET_WALLET = { metamask: "https://metamask.io/download/", phantom: "https://phantom.com/download" };

/*
 * Wallet deep links: open this page inside the wallet app's own browser, where it has an injected
 * provider and the normal list works. UNTESTED ON A DEVICE: the formats follow the wallets' public
 * universal-link docs (MetaMask: metamask.app.link/dapp/<host+path>; Phantom: phantom.app/ul/browse/
 * <encoded url>?ref=<encoded origin>). Check both on a real iPhone and Android before relying on them.
 */
function walletLinks(path: string) {
  const origin = SITE.url.replace(/\/$/, "");
  const host = origin.replace(/^https?:\/\//, "");
  return {
    metamask: `https://metamask.app.link/dapp/${host}${path}`,
    phantom: `https://phantom.app/ul/browse/${encodeURIComponent(`${origin}${path}`)}?ref=${encodeURIComponent(origin)}`,
  };
}

/**
 * The wallet choices, used in the modal and inline on /join.
 *  - a browser with a wallet (desktop extension, or a wallet app's in-app browser): the wallets it announced
 *  - a phone browser with no wallet: open this page in a wallet app, WalletConnect, or a 0 MON check
 *  - a desktop with no extension: says so and where to get one, then WalletConnect / 0 MON check
 * `onSendInstead` replaces the link to /join?via=send; `showSend={false}` drops that row where the
 * page already offers the 0 MON check beside the list (/join), or where only a real wallet will do (/treasury).
 */
export function WalletList({
  onClose,
  onSendInstead,
  showSend = true,
  intent = "signin",
}: {
  onClose?: () => void;
  onSendInstead?: () => void;
  showSend?: boolean;
  intent?: WalletIntent;
}) {
  const connectors = useConnectors();
  const { connectAsync, isPending, variables, reset, submittedAt } = useConnect();
  const { disconnectAsync } = useDisconnect();
  const coarse = useCoarsePointer();
  const path = usePathname();
  const [err, setErr] = useState<string | null>(null);
  // a wallet still holding an earlier connect prompt (EIP-1193 -32002), e.g. from a closed tab
  const [blocked, setBlocked] = useState<Connector | null>(null);
  const stalled = useStalled(isPending, submittedAt, 10000);

  // a wallet that announced itself (EIP-6963), or any injected provider at all
  const announced = connectors.some((c) => c.type === "injected" && c.id !== "injected");
  const hasProvider = typeof window !== "undefined" && !!(window as Window & { ethereum?: unknown }).ethereum;
  const noWallet = !announced && !hasProvider;
  // the generic "injected" entry only when no EIP-6963 wallet announced itself, and never when there
  // is no provider at all (it could only fail)
  const injected = noWallet ? [] : connectors.filter((c) => c.type === "injected" && !(c.id === "injected" && announced));
  // present only when NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is set (src/lib/wagmi.ts)
  const wc = connectors.find((c) => c.type === "walletConnect");
  // the whole address, query string included (a deep link to /portal?tab=… must land on the same view).
  // read at render: this block only shows on touch screens, which are known only after hydration
  const links = walletLinks(`${path || "/"}${coarse && typeof window !== "undefined" ? window.location.search : ""}`);

  async function connect(c: Connector) {
    setErr(null);
    setBlocked(null);
    // a stalled earlier attempt never settles on its own: let it go before asking again
    if (isPending) reset();
    if (c.type === "walletConnect") {
      enableWalletConnect();
      // the QR modal is its own dialog: close ours first so the two never fight
      // over focus, Escape or scroll lock. results come back as toasts.
      onClose?.();
      if (wcDirty) await disconnectAsync({ connector: c }).catch(() => {});
      wcDirty = true;
      try {
        await connectAsync({ connector: c, chainId: CHAIN_ID });
        wcDirty = false;
        // the treasury setup and a swap only need the connection: there is no message to sign there
        toast.ok("Wallet connected", intent === "connect" || path === "/treasury/setup" ? undefined : "Sign the message to finish.");
      } catch (e) {
        const msg = humanError(e);
        if (/cancelled|closed|rejected|request reset/i.test(msg)) return; // they shut the QR modal
        toast.bad(
          "WalletConnect didn’t connect",
          isPendingRequestError(e, { fromWallet: true })
            ? PENDING_REQUEST_MSG
            : WC_MISSING.test(msg)
              ? `It isn’t available right now. ${showSend || onSendInstead ? "Send the 0 MON check instead, or open" : "Open"} this site in your wallet app.`
              : msg,
        );
      }
      return;
    }
    try {
      await connectAsync({ connector: c, chainId: CHAIN_ID });
    } catch (e) {
      if (isPendingRequestError(e, { fromWallet: true })) setBlocked(c);
      else setErr(humanError(e));
    }
  }

  // restored from the back/forward cache mid-connect: that request is gone, start clean
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) reset();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [reset]);

  // while the wallet holds the old prompt, watch for it being approved and finish here
  const finishBlocked = useEffectEvent((c: Connector) => void connect(c));
  useEffect(() => {
    if (!blocked) return;
    let live = true;
    const id = window.setInterval(async () => {
      try {
        const provider = (await blocked.getProvider()) as Eip1193 | undefined;
        const accounts = (await provider?.request({ method: "eth_accounts" })) as unknown[] | undefined;
        if (live && accounts?.length) {
          clearInterval(id);
          finishBlocked(blocked);
        }
      } catch {}
    }, 1500);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [blocked]);

  const stalledConnector = variables && typeof variables.connector !== "function" ? variables.connector : null;
  const locked = isPending && !stalled;

  // drop the stuck request and any half-made session (a never-started WalletConnect throws: ignored)
  async function startOver() {
    const c = stalledConnector ?? blocked;
    reset();
    setErr(null);
    setBlocked(null);
    if (c) await disconnectAsync({ connector: c }).catch(() => {});
    if (c?.type === "walletConnect") wcDirty = false;
  }

  const row =
    "glass glass-hover flex min-h-[64px] w-full items-center gap-3 px-4 py-3.5 text-left disabled:cursor-not-allowed disabled:opacity-60";
  const pendingOn = (c: (typeof connectors)[number]) => locked && variables?.connector === c;
  const sendInner = (
    <>
      <span className="grid h-7 w-7 shrink-0 place-items-center" aria-hidden>
        <Icon name="chip" className="h-5 w-5 text-gold" />
      </span>
      <span className="flex-1">
        <span className="block text-[16px] font-medium text-text">Send the 0 MON check instead</span>
        <span className="block text-[14px] text-mute">Works with any wallet. Send 0 MON to yourself; there is nothing to connect.</span>
      </span>
    </>
  );

  return (
    <>
      <div className="space-y-2.5">
        {noWallet && !coarse && (
          <div>
            <p className="text-[14px] text-dim">
              No wallet extension found in this browser. Get one and reload this page
              {showSend || onSendInstead ? "." : ", or open it in a browser that has your wallet."}
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <a className="btn btn-ghost" href={GET_WALLET.metamask} target="_blank" rel="noreferrer">
                Get MetaMask
              </a>
              <a className="btn btn-ghost" href={GET_WALLET.phantom} target="_blank" rel="noreferrer">
                Get Phantom
              </a>
            </div>
          </div>
        )}
        {noWallet && coarse && (
          <div className="glass px-4 py-3.5" data-testid="open-in-wallet">
            <div className="flex items-center gap-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center" aria-hidden>
                <Icon name="external" className="h-5 w-5 text-gold" />
              </span>
              <span className="flex-1">
                <span className="block text-[16px] font-medium text-text">Open in my wallet app</span>
                <span className="block text-[14px] text-mute">This page opens in the wallet’s own browser. {intent === "connect" ? "Connect" : "Sign in"} there.</span>
              </span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <a className="btn btn-ghost" href={links.metamask} rel="noreferrer">
                MetaMask
              </a>
              <a className="btn btn-ghost" href={links.phantom} rel="noreferrer">
                Phantom
              </a>
            </div>
          </div>
        )}
        {injected.map((c) => (
          <button key={c.uid} type="button" disabled={locked} aria-busy={pendingOn(c)} onClick={() => connect(c)} className={row}>
            {c.icon ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.icon} alt="" className="h-7 w-7 rounded-md" />
            ) : (
              <span className="grid h-7 w-7 place-items-center" aria-hidden>
                <Icon name="wallet" className="h-5 w-5 text-gold" />
              </span>
            )}
            <span className="flex-1 text-[16px] font-medium text-text">{connectorLabel(c.id, c.name, c.type)}</span>
            {pendingOn(c) && <Icon name="spinner" className="h-4 w-4 text-gold" />}
          </button>
        ))}
        {wc && (
          <button type="button" disabled={locked} aria-busy={pendingOn(wc)} onClick={() => connect(wc)} className={row}>
            <span className="grid h-7 w-7 place-items-center" aria-hidden>
              <Icon name="wallet" className="h-5 w-5 text-gold" />
            </span>
            <span className="flex-1">
              <span className="block text-[16px] font-medium text-text">Use a wallet app (WalletConnect)</span>
              <span className="block text-[14px] text-mute">{coarse ? "Pick your wallet app from a list." : "Scan a QR code with your phone."}</span>
            </span>
            {pendingOn(wc) && <Icon name="spinner" className="h-4 w-4 text-gold" />}
          </button>
        )}
        {showSend &&
          (onSendInstead ? (
            <button type="button" className={row} onClick={onSendInstead}>
              {sendInner}
            </button>
          ) : (
            <Link href="/join?via=send" onClick={onClose} className={row}>
              {sendInner}
            </Link>
          ))}
      </div>
      {locked && <WalletWaiting className="mt-3" />}
      {err && (
        <p role="alert" className="mt-3 text-[14px] text-bad">
          {err}
        </p>
      )}
      {blocked && (
        <div className="mt-4">
          <StalledNote onRetry={() => void connect(blocked)} onStartOver={() => void startOver()}>
            <p>{PENDING_REQUEST_MSG}</p>
            <p className="mt-1 text-[13px] text-mute">If you approve it instead, this page carries on by itself.</p>
          </StalledNote>
        </div>
      )}
      {stalled && !blocked && (
        <div className="mt-4">
          <StalledNote onRetry={() => stalledConnector && void connect(stalledConnector)} onStartOver={() => void startOver()}>
            <p>{STALLED_COPY}</p>
          </StalledNote>
        </div>
      )}
    </>
  );
}

/* ── wrong chain ───────────────────────────────────────────── */
function WrongChain() {
  const { switchChainAsync, isPending, error } = useSwitchChain();
  const { disconnect } = useDisconnect();
  return (
    <>
      <Header title="Switch to Monad" sub={`This site only works on ${CHAIN.name} (chain ID ${CHAIN_ID}).`} />
      <div className="mt-5 flex gap-2">
        <button
          type="button"
          className="btn btn-primary flex-1"
          disabled={isPending}
          aria-busy={isPending}
          onClick={() => switchChainAsync({ chainId: CHAIN_ID }).catch(() => {})}
        >
          {isPending ? <Icon name="spinner" /> : "Switch network"}
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => disconnect()}>
          Disconnect
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[14px] text-bad">
          {humanError(error)}
        </p>
      )}
    </>
  );
}

/* ── step 2/3: verify + verified ───────────────────────────── */
function Verify({
  address,
  connectorName,
  onClose,
  onConnect,
}: {
  address: `0x${string}`;
  connectorName?: string;
  onClose: () => void;
  /** walletless session: offer to connect a wallet instead of "disconnect" */
  onConnect?: () => void;
}) {
  const { session, isHolder, isLoading } = useSession();
  const sig = useVerifyBySignature();
  const tx = useVerifyByTransaction();
  const logout = useLogout();
  const { disconnect, disconnectAsync } = useDisconnect();
  const [mode, setMode] = useState<"sig" | "tx">("sig");
  // a signature / transaction prompt the wallet never answered: offer a way out instead of a forever
  // spinner. The clock starts when the wallet is actually asked, not while the site fetches the code.
  const sigStalled = useStalled(sig.phase === "wallet", sig.walletAt, 10000);
  const txStalled = useStalled(tx.phase === "wallet" || tx.phase === "confirm", tx.walletAt, 45000);
  const busy = (sig.isPending && !sigStalled) || (tx.isPending && !txStalled);
  const anyErr = sig.error ?? tx.error;
  const err = anyErr ? humanError(anyErr) : null;
  const signingOut = logout.isPending;

  // one toast per sign-in, from the sign-in itself: reopening the picker never repeats it
  const signedIn = (s: { balance: number }) =>
    toast.ok("Signed in", s.balance > 0 ? `Holding ${s.balance} Simp Cult NFT${s.balance === 1 ? "" : "s"}` : "This wallet holds no Simp Cult NFT.");
  const start = (m: "sig" | "tx") => (m === "sig" ? sig.mutate(undefined, { onSuccess: signedIn }) : tx.mutate(undefined, { onSuccess: signedIn }));

  return (
    <>
      <Header
        title={session ? "You’re signed in" : "Sign the message"}
        sub={
          <span className="flex flex-wrap items-center gap-2">
            <span className="mono">{short(address)}</span>
            <a
              className="-my-3.5 -ml-2.5 inline-flex h-11 w-11 items-center justify-center text-mute hover:text-white"
              href={explorerAddress(address)}
              target="_blank"
              rel="noreferrer"
              title="View on the explorer"
              aria-label="View on the explorer"
            >
              <Icon name="external" className="h-3.5 w-3.5" />
            </a>
            {connectorName && <span className="text-mute">· {connectorName}</span>}
          </span>
        }
      />

      {session ? (
        <div className="mt-6 space-y-5">
          {/* a brass ring, like the bezel round the machine's win lamp */}
          <motion.div
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.22, ease: [0.23, 1, 0.32, 1] }}
            className="mx-auto grid h-14 w-14 place-items-center rounded-full border-2 border-gold text-gold-hi shadow-[inset_0_0_0_4px_var(--ink-2),inset_0_0_0_5px_var(--gold-lo),0_1px_0_rgb(246_220_149/0.25)]"
            aria-hidden
          >
            <motion.svg
              viewBox="0 0 24 24"
              className="h-6 w-6"
              fill="none"
              stroke="currentColor"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <motion.path
                d="M5 13l4 4L19 7"
                initial={{ pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
              />
            </motion.svg>
          </motion.div>

          <div className="flex flex-wrap items-center gap-3">
            <span className={`pill ${isHolder ? "pill-ok" : "pill-warn"}`}>
              {isHolder ? `Holder · ${session.balance} NFT${session.balance === 1 ? "" : "s"}` : "Not a holder"}
            </span>
            <span className="pill">{session.method === "siwe" ? "Signature" : "0 MON check"}</span>
          </div>
          {!isHolder && (
            <p className="text-sm text-dim">
              This wallet holds no Simp Cult NFT. You can still earn points. Find one on{" "}
              <a className="link tap" href={LINKS.opensea} target="_blank" rel="noreferrer">
                OpenSea
              </a>{" "}
              or use a different wallet.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Link href="/portal" onClick={onClose} className="btn btn-primary">
              Go to my points
            </Link>
            <Link href="/join" onClick={onClose} className="btn btn-ghost">
              Telegram 3×
            </Link>
          </div>
          <div className="flex justify-between text-[14px] text-mute">
            <button
              type="button"
              className="-mx-2 inline-flex min-h-11 items-center gap-2 px-2 hover:text-white disabled:cursor-wait disabled:opacity-60"
              onClick={() => logout.mutate()}
              disabled={signingOut}
              aria-busy={signingOut}
            >
              {signingOut && <Icon name="spinner" className="h-3.5 w-3.5" />}
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
            {onConnect ? (
              <button type="button" className="-mx-2 min-h-11 px-2 hover:text-white" onClick={onConnect}>
                Connect a wallet
              </button>
            ) : (
              <button
                type="button"
                className="-mx-2 min-h-11 px-2 hover:text-white disabled:cursor-wait disabled:opacity-60"
                disabled={signingOut}
                onClick={() => {
                  logout.mutate();
                  disconnect();
                }}
              >
                Disconnect
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-6 space-y-5">
          <div className="segment w-full pointer-coarse:[&>button]:h-11" role="group" aria-label="How to sign in">
            <button type="button" className="flex-1" data-active={mode === "sig"} aria-pressed={mode === "sig"} onClick={() => setMode("sig")}>
              Sign (free)
            </button>
            <button type="button" className="flex-1" data-active={mode === "tx"} aria-pressed={mode === "tx"} onClick={() => setMode("tx")}>
              0 MON check
            </button>
          </div>

          {mode === "sig" ? (
            <p className="text-sm leading-relaxed text-dim">
              You&rsquo;ll sign a plain-text message (Sign-In with Ethereum). It names this site, your address, the
              Monad chain ID and a one-time code that expires in 5 minutes.
            </p>
          ) : (
            <p className="text-sm leading-relaxed text-dim">
              For wallets that can&rsquo;t sign messages: send <span className="text-text">0 MON from your address to your own
              address</span> with a one-time code in the data field. Only gas is spent. We check the mined transaction.
            </p>
          )}

          {mode === "sig" && <FreeNote />}
          <button
            type="button"
            className="btn btn-primary w-full"
            disabled={busy || isLoading}
            aria-busy={busy}
            onClick={() => start(mode)}
          >
            {busy ? <Icon name="spinner" /> : mode === "sig" ? "Sign in (free)" : "Send the 0 MON check"}
          </button>
          <SignInStatus sig={sig.phase} tx={tx.phase} sigStalled={sigStalled} txStalled={txStalled} className="text-center" />
          {(sigStalled || txStalled) && (
            <StalledNote
              onRetry={() => {
                sig.reset();
                tx.reset();
                start(mode);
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
              {err}
            </p>
          )}
          <button type="button" className="min-h-11 w-full text-center text-[14px] text-mute hover:text-white" onClick={() => disconnect()}>
            Disconnect
          </button>
          <SafetyToggle />
        </div>
      )}
    </>
  );
}

/* ── bits ─────────────────────────────────────────────────── */
/**
 * One status line under a sign-in button, per phase: nothing while the site fetches the code (the
 * button spins), "check your wallet" only once the wallet has been asked, then what the site is doing.
 */
export function SignInStatus({
  sig,
  tx,
  sigStalled,
  txStalled,
  className = "",
}: {
  sig: SignInPhase;
  tx: SignInPhase;
  sigStalled: boolean;
  txStalled: boolean;
  className?: string;
}) {
  const line =
    sig === "wallet" && !sigStalled
      ? WAITING_COPY
      : sig === "verify"
        ? "Signed. Checking it now…"
        : tx === "wallet" && !txStalled
          ? `${WAITING_COPY} Then it takes a few seconds to confirm on Monad.`
          : tx === "confirm" && !txStalled
            ? "Sent. Waiting for Monad to confirm it…"
            : tx === "verify"
              ? "Confirmed. Checking it now…"
              : null;
  // the live region stays mounted so each new line is announced
  return (
    <p className={`text-[14px] leading-relaxed text-dim empty:hidden ${className}`} role="status" aria-live="polite">
      {line}
    </p>
  );
}

function Header({ title, sub }: { title: string; sub: React.ReactNode }) {
  return (
    <div>
      {/* pr: clear of the dialog's close button in the corner */}
      <h2 className="t-h2 pr-11 text-[28px]">{title}</h2>
      <div className="mt-2 text-[14px] text-dim">{sub}</div>
    </div>
  );
}
/** right above every sign button: what a signature is, in one line */
export function FreeNote({ className = "" }: { className?: string }) {
  return (
    <p className={`flex items-start gap-2 text-[14px] leading-snug text-text ${className}`}>
      <Icon name="shield" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" />
      <span>Free signature, not a transaction. No gas, nothing moves.</span>
    </p>
  );
}

/** the security note, one tap away instead of a paragraph under every step */
export function SafetyToggle({ intent = "signin" }: { intent?: WalletIntent }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-5">
      <button
        type="button"
        className="-mx-1 inline-flex min-h-11 items-center gap-2 px-1 text-[14px] text-dim hover:text-text"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="shield" className="h-3.5 w-3.5 text-gold" />
        Is this safe?
        <span className={`text-gold transition-transform duration-200 ${open ? "rotate-45" : ""}`} aria-hidden>
          +
        </span>
      </button>
      <p id={id} hidden={!open} className="mt-1 text-[14px] leading-relaxed text-mute">
        {intent === "connect"
          ? "Connecting only shows this page your address. Nothing moves, and no approval is asked for."
          : "Signing in never asks for an approval. If a prompt asks to approve tokens or switch networks here, reject it."}
      </p>
    </div>
  );
}
