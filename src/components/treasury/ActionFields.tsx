"use client";

import { useState, type InputHTMLAttributes, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatUnits, isAddressEqual, zeroAddress, type Address } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { KIND, parseAddress, parseAmount, parseArtwork, type DaoAction } from "@/lib/treasury/actions";
import { mon } from "@/lib/treasury/check";
import { readToken, useBalances } from "@/lib/treasury/holdings";
import { useMonad } from "@/lib/treasury/hooks";
import type { Token } from "@/lib/treasury/tokens";

/** what someone typed, before it is known to make sense */
export type Draft = { kind: number; token: string; other: string; collection: string; id: string; to: string; amount: string; uri: string };
export const NEW_DRAFT: Draft = { kind: KIND.mon, token: "", other: "", collection: NFT_ADDRESS, id: "", to: "", amount: "", uri: "" };

const OTHER = "other";
const NAMES: Record<number, string> = {
  [KIND.decision]: "A decision only",
  [KIND.mon]: "Send MON",
  [KIND.token]: "Send a token",
  [KIND.nft]: "Send an NFT",
  [KIND.artwork]: "Change the NFT images",
};

/** the finished action, or the first thing still wrong with it */
export function readDraft(d: Draft, treasury: Address, token: Token | null): { action: DaoAction } | { missing: string } {
  const none = { target: zeroAddress, to: zeroAddress, amount: 0n, uri: "" };
  if (d.kind === KIND.decision) return { action: { ...none, kind: d.kind } };
  if (d.kind === KIND.artwork) {
    const uri = parseArtwork(d.uri);
    return uri ? { action: { ...none, kind: d.kind, uri } } : { missing: "Give a folder address that starts with ipfs:// or https:// and ends in /." };
  }
  const to = parseAddress(d.to);
  if (!to) return { missing: "Give the full address it goes to." };
  if (isAddressEqual(to, treasury)) return { missing: "That is the treasury itself." };
  if (d.kind === KIND.nft) {
    const target = parseAddress(d.collection);
    if (!target) return { missing: "Give the full address of the NFT collection." };
    if (!/^\d{1,30}$/.test(d.id.trim())) return { missing: "Give the number of the NFT." };
    return { action: { ...none, kind: d.kind, target, to, amount: BigInt(d.id.trim()) } };
  }
  if (d.kind === KIND.token && !token) return { missing: "Pick a token." };
  const amount = parseAmount(d.amount, d.kind === KIND.token ? token!.decimals : 18);
  if (amount === null) return { missing: "Give an amount above zero, like 12.5." };
  return { action: { ...none, kind: d.kind, to, amount, target: d.kind === KIND.token ? token!.address : zeroAddress } };
}

/** the form's state and what it adds up to */
export function useDraft(treasury: Address, start: number = KIND.mon) {
  const [draft, setDraft] = useState<Draft>({ ...NEW_DRAFT, kind: start });
  const client = useMonad();
  const held = useBalances(treasury);
  const typed = draft.token === OTHER ? parseAddress(draft.other) : null;
  const looked = useQuery({
    queryKey: ["token", typed],
    enabled: !!typed && !isAddressEqual(typed, NFT_ADDRESS),
    staleTime: Infinity,
    queryFn: () => readToken(client, typed!),
  });
  const token = draft.token === OTHER ? (typed && looked.data) || null : (held.data?.tokens.find((t) => t.token.address === draft.token)?.token ?? null);
  return {
    draft,
    set: (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change })),
    reset: () => setDraft({ ...NEW_DRAFT, kind: start }),
    held: held.data,
    token,
    noToken: !!typed && !looked.isFetching && !token,
    result: readDraft(draft, treasury, token),
  };
}

/** one of a few keys to choose from */
export function Choice({ on, pick, children }: { on: boolean; pick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      data-on={on}
      onClick={pick}
      className="glass glass-hover min-h-11 rounded-lg px-4 py-2.5 text-left text-[14.5px] data-[on=true]:border-[var(--gold-hi)] data-[on=true]:shadow-[inset_0_0_0_1px_var(--gold-hi),var(--shadow-1)]"
    >
      {children}
    </button>
  );
}

export function ActionFields({ form, kinds }: { form: ReturnType<typeof useDraft>; kinds: readonly number[] }) {
  const { draft: d, set, held, token } = form;
  const amountHeld = d.kind === KIND.mon ? held && `${mon(held.mon)} MON` : token && held && `${formatUnits(held.tokens.find((t) => isAddressEqual(t.token.address, token.address))?.amount ?? 0n, token.decimals)} ${token.symbol}`;
  const text = (key: keyof Draft, label: string, more: InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-[14px] text-dim">
      {label}
      <input className="input mt-1.5" autoComplete="off" spellCheck={false} value={String(d[key])} onChange={(e) => set({ [key]: e.target.value })} {...more} />
    </label>
  );
  const addressField = (key: "to" | "collection" | "other", label: string) =>
    text(key, label, { className: "input mono mt-1.5 text-[13px]", placeholder: "0x…", "aria-invalid": !!d[key] && !parseAddress(d[key]) });

  return (
    <div className="space-y-4">
      <fieldset>
        <legend className="text-[14px] text-dim">What should happen</legend>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-2">
          {kinds.map((k) => (
            <Choice key={k} on={d.kind === k} pick={() => set({ kind: k })}>{NAMES[k]}</Choice>
          ))}
        </div>
      </fieldset>

      {d.kind === KIND.token && (
        <>
          <label className="block text-[14px] text-dim">
            Token
            <select className="input mt-1.5" value={d.token} onChange={(e) => set({ token: e.target.value })}>
              <option value="">Pick one</option>
              {held?.tokens.map(({ token: t }) => <option key={t.address} value={t.address}>{t.symbol}</option>)}
              <option value={OTHER}>Another token, by its address</option>
            </select>
          </label>
          {d.token === OTHER && addressField("other", "Address of the token")}
          {token && <p className="mono break-all text-[12px] text-mute">{token.symbol}: {token.address}</p>}
          {form.noToken && <p className="text-[13px] text-bad">There is no token at this address.</p>}
        </>
      )}
      {d.kind === KIND.nft && (
        <>
          {addressField("collection", "Collection (filled in: Simp Cult)")}
          {text("id", "Number of the NFT", { inputMode: "numeric", placeholder: "123" })}
        </>
      )}
      {(d.kind === KIND.mon || (d.kind === KIND.token && token)) && (
        <div>
          {text("amount", "Amount", { inputMode: "decimal", placeholder: "0.0" })}
          {amountHeld && <p className="num mt-1 text-[13px] text-mute">The treasury holds {amountHeld}.</p>}
        </div>
      )}
      {d.kind !== KIND.decision && d.kind !== KIND.artwork && addressField("to", "Goes to")}
      {d.kind === KIND.artwork && (
        <div>
          {text("uri", "New folder for the metadata", { className: "input mono mt-1.5 text-[13px]", placeholder: "ipfs://…/", maxLength: 200, "aria-invalid": !!d.uri && !parseArtwork(d.uri) })}
          <p className="mt-1 text-[13px] text-mute">Each NFT reads its name and picture from this folder plus its number. A wrong folder breaks all 421 pictures until it is changed again.</p>
        </div>
      )}
    </div>
  );
}
