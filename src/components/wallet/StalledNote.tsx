"use client";

/**
 * The way out of a wallet prompt that never answered (or one the wallet is still holding from an
 * earlier visit): say what to do, and offer a retry that doesn't need a page reload.
 */
export function StalledNote({
  children,
  onRetry,
  onCancel,
  retryLabel = "try again",
}: {
  children: React.ReactNode;
  onRetry: () => void;
  onCancel?: () => void;
  retryLabel?: string;
}) {
  return (
    <div role="alert" className="rounded-md border border-warn/40 bg-warn/10 px-3.5 py-3 text-[13px] leading-relaxed text-text">
      {children}
      <div className="mt-2.5 flex flex-wrap gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>
          {retryLabel}
        </button>
        {onCancel && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
            cancel
          </button>
        )}
      </div>
    </div>
  );
}
