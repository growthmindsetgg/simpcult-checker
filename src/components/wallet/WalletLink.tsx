"use client";

import { useState, type ReactNode } from "react";
import { WalletModal } from "./WalletModal";

/** The wallet box, opened from inside a sentence. On phones the header's own button sits in the menu. */
export function WalletLink({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="link" onClick={() => setOpen(true)} aria-haspopup="dialog">
        {children}
      </button>
      <WalletModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
