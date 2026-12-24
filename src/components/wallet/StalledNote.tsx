"use client";

/** shown straight away under a spinner while a wallet prompt is open */
export const WAITING_COPY = "Check your wallet app. Approve or reject the request there.";
/** shown once the prompt has gone quiet (useStalled) */
export const STALLED_COPY = "Still waiting? If you closed your wallet or this tab, start over.";

export function WalletWaiting({ className = "" }: { className?: string }) {
  return (
    <p className={`text-[14px] leading-relaxed text-dim ${className}`} role="status" aria-live="polite">
      {WAITING_COPY}
    </p>
  );
}

/**
 * The way out of a wallet prompt that never answered (or one the wallet is still holding from an
 * earlier visit): say what to do, offer a retry that doesn't need a page reload, and a clean
 * "start over" (disconnect + drop a half-made WalletConnect session) when the caller has one.
 */
export function StalledNote({
  children,
  onRetry,
  onStartOver,
  onCancel,
  retryLabel = "Try again",
}: {
  children: React.ReactNode;
  onRetry: () => void;
  onStartOver?: () => void;
  onCancel?: () => void;
  retryLabel?: string;
}) {
  return (
    <div role="alert" className="rounded-md border border-warn/40 bg-warn/10 px-3.5 py-3 text-[14px] leading-relaxed text-text">
      {children}
      <div className="mt-3 flex flex-wrap gap-2">
        {onStartOver && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onStartOver}>
            Start over
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>
          {retryLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
