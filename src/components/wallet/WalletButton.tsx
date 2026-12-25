"use client";

import { useState } from "react";
import { useMounted } from "@/lib/useMounted";
import { useAccount } from "wagmi";
import { short } from "@/lib/config";
import { useSession } from "@/lib/useSession";
import { WalletModal, type WalletIntent } from "./WalletModal";

/**
 * `variant="quiet"` keeps the button brass even before connecting, so it never
 * competes with the page's one neon call to action (the nav uses it).
 * Someone verified by self-transaction has a session but no connected wallet:
 * they see their address too. With `intent="connect"` only a connected wallet counts (a swap needs one,
 * not a sign-in), so there the button keeps its words.
 */
export function WalletButton({
  className = "",
  variant = "primary",
  label: signedOutLabel = "Sign in",
  intent = "signin",
  onOpen,
}: {
  className?: string;
  variant?: "primary" | "quiet";
  /** the signed-out legend, e.g. "Sign in to vote" */
  label?: string;
  intent?: WalletIntent;
  /** runs before the picker opens (the mobile menu closes itself first) */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const mounted = useMounted();
  const { address, isConnected } = useAccount();
  const { session, isHolder, isPending: sessionPending } = useSession();

  const connectOnly = intent === "connect";
  const shown = mounted && (isConnected || (!!session && !connectOnly));
  // a connected wallet while the session is still loading: just the address, no "sign in" yet
  // (it would flash for as long as /api/auth/session takes after every reload)
  const checking = shown && !session && sessionPending;
  const label = !shown ? signedOutLabel : connectOnly || checking ? short(address) : session ? short(session.address) : `${short(address)} · Sign in`;
  const dot = session ? (isHolder ? "bg-ok" : "bg-warn") : checking ? "bg-mute motion-safe:animate-pulse" : "bg-gold";

  return (
    <>
      <button
        type="button"
        className={`btn ${shown || variant === "quiet" ? "btn-ghost" : "btn-primary"} ${className}`}
        onClick={() => {
          onOpen?.();
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-busy={checking || undefined}
      >
        {shown && <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />}
        {shown ? <span className="mono">{label}</span> : label}
      </button>
      <WalletModal open={open} onClose={() => setOpen(false)} intent={intent} />
    </>
  );
}
