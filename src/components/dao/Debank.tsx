/** DeBank's mark, drawn here: a D in front of a B */
export function DebankMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 91 102" className={className} aria-hidden="true">
      <path
        fill="#ff9b80"
        fillRule="evenodd"
        d="M20 0h45.5a25.5 25.5 0 0 1 19 42.5a12.5 12.5 0 0 1 0 17a25.5 25.5 0 0 1-19 42.5H20zM50 21v11h13.5a5.5 5.5 0 0 0 0-11zM50 70v11h13.5a5.5 5.5 0 0 0 0-11z"
      />
      <path fill="#ff6238" d="M0 0a51 51 0 0 1 0 102V80a29 29 0 0 0 0-58z" />
    </svg>
  );
}

/** opens a wallet's page on DeBank */
export function DebankLink({ wallet }: { wallet: string }) {
  return (
    <a className="btn btn-ghost btn-sm" href={`https://debank.com/profile/${wallet.toLowerCase()}`} target="_blank" rel="noreferrer">
      <DebankMark className="h-4 w-auto" />
      See it on DeBank
    </a>
  );
}
