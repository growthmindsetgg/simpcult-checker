"use client";

import { useState, type ReactNode } from "react";
import { getAddress, isAddressEqual, type Address } from "viem";
import { Icon } from "@/components/Icon";
import { explorerAddress } from "@/lib/config";
import type { Line } from "@/lib/treasury/actions";
import type { Launch, TreasuryState } from "@/lib/treasury/state";

/** copies text and says so for a moment */
export function Copy({ text, label = "Copy", className = "btn btn-ghost btn-sm" }: { text: string; label?: string; className?: string }) {
  const [said, setSaid] = useState<string | null>(null);
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        navigator.clipboard
          .writeText(text)
          .then(() => setSaid("Copied"), () => setSaid("Copy it by hand"))
          .finally(() => setTimeout(() => setSaid(null), 1800))
      }
    >
      <Icon name={said === "Copied" ? "check" : "copy"} className="h-3.5 w-3.5" />
      <span aria-live="polite">{said ?? label}</span>
    </button>
  );
}

/** a whole address, never shortened: this is what people compare before they sign */
export function Addr({ a, name, children }: { a: Address; name?: ReactNode; children?: ReactNode }) {
  const full = getAddress(a);
  return (
    <div className="min-w-0">
      {name && <p className="t-caps mb-1">{name}</p>}
      <p className="mono break-all text-[13.5px] leading-relaxed text-text">{full}</p>
      <p className="mt-1.5 flex flex-wrap items-center gap-2">
        <Copy text={full} />
        <a href={explorerAddress(full)} target="_blank" rel="noreferrer" className="link tap inline-flex items-center gap-1 text-[13px]">
          Explorer <Icon name="external" className="h-3 w-3" />
        </a>
        {children}
      </p>
    </div>
  );
}

const TONE = { plain: "text-dim", warn: "text-warn", danger: "text-bad" } as const;

/** what a transaction does, one sentence a line; warnings carry a sign as well as a colour */
export function Lines({ lines }: { lines: Line[] }) {
  return (
    <ul className="space-y-1.5">
      {lines.map((l, i) => (
        <li key={i} className={`flex gap-2 text-[14.5px] leading-snug ${TONE[l.tone]}`}>
          {l.tone !== "plain" && <Icon name="warn" className="mt-0.5 h-4 w-4 shrink-0" />}
          <span className="min-w-0 [overflow-wrap:anywhere]">{l.text}</span>
        </li>
      ))}
    </ul>
  );
}

export function roleOf(a: Address, l: Launch, s: Pick<TreasuryState, "mainWallet">): string {
  if (isAddressEqual(a, s.mainWallet)) return "Main wallet";
  if (isAddressEqual(a, l.settings.secondKey)) return "Second key";
  if (isAddressEqual(a, l.settings.backupKey)) return "Backup key";
  return "Signer";
}

export function Note({ tone = "warn", children }: { tone?: "warn" | "bad" | "ok"; children: ReactNode }) {
  return (
    <p className={`flex gap-2 text-[14px] leading-snug ${tone === "warn" ? "text-warn" : tone === "bad" ? "text-bad" : "text-ok"}`} role={tone === "bad" ? "alert" : undefined}>
      <Icon name={tone === "ok" ? "check" : "warn"} className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** a fact read from the chain, with a tick or a cross */
export function Fact({ ok, children }: { ok: boolean | undefined; children: ReactNode }) {
  return (
    <li className="flex gap-2.5 text-[14.5px] leading-snug">
      <Icon
        name={ok === undefined ? "spinner" : ok ? "check" : "warn"}
        className={`mt-0.5 h-4 w-4 shrink-0 ${ok === undefined ? "animate-spin text-mute" : ok ? "text-ok" : "text-warn"}`}
      />
      <span className="min-w-0 text-dim [overflow-wrap:anywhere]">
        {children}
        <span className="sr-only">{ok === undefined ? " (checking)" : ok ? " (yes)" : " (not yet)"}</span>
      </span>
    </li>
  );
}
