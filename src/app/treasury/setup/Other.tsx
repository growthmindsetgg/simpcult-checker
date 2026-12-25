"use client";

import { useEffect, useRef, useState } from "react";
import { formatUnits, isAddressEqual, parseEther, type Address } from "viem";
import { useAccount, useDisconnect } from "wagmi";
import { Icon } from "@/components/Icon";
import { Addr, Note, roleOf } from "@/components/treasury/Bits";
import { WalletList } from "@/components/wallet/WalletModal";
import { parseAddress } from "@/lib/treasury/actions";
import { mon, RESERVE } from "@/lib/treasury/check";
import { useEverything, useNfts } from "@/lib/treasury/holdings";
import { useSigner } from "@/lib/treasury/hooks";
import type { Launch, TreasuryState } from "@/lib/treasury/state";
import { keyOf, nameOf, sweep, type Item, type Progress } from "@/lib/treasury/sweep";
import { listed } from "@/lib/treasury/tokens";
import { humanError } from "@/lib/useSession";

/** less MON than this isn't worth a row: it is what a payment leaves behind for its own fee */
const DUST = parseEther("0.05");

/** connect any wallet but the main one, see what it holds, and move all of it into the treasury */
export function Other({ launch, state, main }: { launch: Launch; state: TreasuryState; main: Address }) {
  const { address } = useAccount();
  const { disconnect, isPending } = useDisconnect();
  if (!address) return <WalletList showSend={false} />;
  if (isAddressEqual(address, main)) {
    return (
      <div className="space-y-3">
        <p className="text-[14.5px] text-dim">The main wallet is connected now. Switch to the other wallet in your wallet app, or disconnect this one and pick the other.</p>
        <button type="button" className="btn btn-primary btn-sm" disabled={isPending} onClick={() => disconnect()}>Connect the other wallet</button>
      </div>
    );
  }
  if (isAddressEqual(address, launch.treasury)) return <Note>This is the treasury itself. Connect the wallet the money is in now.</Note>;
  return <Contents key={address} launch={launch} state={state} main={main} wallet={address} />;
}

/** a key that signs is mostly connected here to sign, so its own money is only offered when someone asks */
function Signer({ role, onShow }: { role: string; onShow: () => void }) {
  return (
    <div className="space-y-3">
      <p className="text-[14.5px] text-dim">The {role.toLowerCase()} is connected now. It signs for the treasury and is not a wallet to empty. Connect the other wallet instead.</p>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onShow}>Show what it holds anyway</button>
    </div>
  );
}

function Contents({ launch, state, main, wallet }: { launch: Launch; state: TreasuryState; main: Address; wallet: Address }) {
  const signer = useSigner();
  const [extra, setExtra] = useState<Address[]>([]);
  const [text, setText] = useState("");
  // what someone has ticked or unticked themselves; the rest goes by what it is
  const [marks, setMarks] = useState<Record<string, boolean>>({});
  const [sure, setSure] = useState(false);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [busy, setBusy] = useState(false);
  const [end, setEnd] = useState<{ tone: "ok" | "warn" | "bad"; text: string } | null>(null);
  const [show, setShow] = useState(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const { data, error } = useEverything(wallet, extra);
  const { data: nfts, error: nftError } = useNfts(wallet);
  const { disconnect } = useDisconnect();

  const role = roleOf(wallet, launch, state);
  const signs = state.owners.some((o) => isAddressEqual(o, wallet));
  if (signs && !show) return <Signer role={role} onShow={() => setShow(true)} />;
  if (!data || !nfts) {
    if (error || nftError) return <Note tone="bad">Couldn&apos;t read what this wallet holds. Trying again by itself.</Note>;
    return <p className="text-mute" aria-live="polite">Looking up what this wallet holds…</p>;
  }
  if (data.kind === "contract") {
    return <Note>This wallet is a contract, for example a multisig. Its money can only be sent from its own app, to the treasury address {launch.treasury}.</Note>;
  }

  const spare = data.mon - (data.kind === "smart" ? RESERVE : 0n);
  const known: Item[] = [
    ...(spare > DUST ? [{ kind: "mon", amount: spare } as const] : []),
    ...nfts.ids.map((id) => ({ kind: "nft", id }) as const),
    ...data.tokens.filter((t) => listed(t.token.address)).map((t) => ({ kind: "token", ...t }) as const),
  ];
  const strange: Item[] = data.tokens.filter((t) => !listed(t.token.address)).map((t) => ({ kind: "token", ...t }) as const);
  const all = [...known, ...strange];
  const on = (i: Item) => marks[keyOf(i)] ?? known.includes(i);
  const go = all.filter(on);
  const token = parseAddress(text);

  async function move() {
    setBusy(true);
    setEnd(null);
    setProgress({});
    try {
      const r = await sweep({
        client: signer.client,
        from: wallet,
        treasury: launch.treasury,
        main,
        items: go,
        send: signer.send,
        going: () => here.current,
        on: (key, p) => {
          setProgress((x) => ({ ...x, [key]: p }));
          // what its own contract refuses would only be refused again
          if (typeof p === "object") setMarks((x) => ({ ...x, [key]: false }));
        },
      });
      setEnd(
        r.refused
          ? { tone: "warn", text: `Everything else has moved, but ${r.refused === 1 ? "one thing" : `${r.refused} things`} could not. ${r.monKept ? "The MON is still here, because trying again costs fees. Press Move once more to send it without them." : ""}` }
          : { tone: "ok", text: "Everything you ticked is in the treasury." },
      );
    } catch (e) {
      setProgress((x) => Object.fromEntries(Object.entries(x).filter(([, p]) => p === "done" || typeof p === "object")));
      setEnd({ tone: "bad", text: `Stopped. ${humanError(e)} What is still on this list has not moved.` });
    } finally {
      setBusy(false);
      setSure(false);
      void signer.refresh();
    }
  }

  const row = (i: Item) => {
    const key = keyOf(i);
    const p = progress[key];
    return (
      <li key={key} className="border-t border-line first:border-t-0">
        <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2.5 text-[14.5px]">
          <input type="checkbox" className="mt-1" checked={on(i)} disabled={busy} onChange={(e) => setMarks({ ...marks, [key]: e.target.checked })} />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="num block">
              {i.kind === "token" && !listed(i.token.address) ? `${formatUnits(i.amount, i.token.decimals)} “${i.token.symbol}”` : nameOf(i)}
            </span>
            {i.kind === "token" && <span className="mono block break-all text-[12px] text-mute">{i.token.address}</span>}
            {typeof p === "object" && <span className="block text-[13px] text-warn">{p.refused}</span>}
          </span>
          {p && typeof p !== "object" && (
            <span className={`inline-flex shrink-0 items-center gap-1.5 text-[13px] ${p === "done" ? "text-ok" : "text-dim"}`}>
              <Icon name={p === "done" ? "check" : "spinner"} className={`h-3.5 w-3.5 ${p === "done" ? "" : "animate-spin"}`} />
              {p === "done" ? "moved" : p === "wallet" ? "confirm in your wallet" : p === "sent" ? "on its way" : "checking"}
            </span>
          )}
        </label>
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <Addr a={wallet} name={signs ? `Connected now: the ${role.toLowerCase()}` : "The other wallet, connected now"} />
      {signs && <Note>This wallet signs for the treasury. Only go on if this is really the wallet you want to empty.</Note>}
      {!data.all && <Note>Monad&apos;s list of tokens didn&apos;t answer, so some may be missing here. It is asked again by itself. You can also add a token by its address below.</Note>}
      {all.length === 0 ? (
        <Note tone="ok">There is nothing left to move in this wallet{data.mon > 0n && ` (${mon(data.mon)} MON stay${data.kind === "smart" ? "" : " from the fees"})`}.</Note>
      ) : (
        <>
          {known.length > 0 && <ul className="rounded-[var(--r-lg)] border border-line px-4">{known.map(row)}</ul>}
          {strange.length > 0 && (
            <div className="rounded-[var(--r-lg)] border border-line p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="t-caps">Tokens not on Monad&apos;s list</p>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy}
                  onClick={() => setMarks({ ...marks, ...Object.fromEntries(strange.map((i) => [keyOf(i), !strange.every(on)])) })}
                >
                  {strange.every(on) ? "Untick all" : "Tick all"}
                </button>
              </div>
              <p className="mt-1.5 text-[13.5px] text-mute">Nobody has checked these, and the names are their own claim. Many are junk that strangers send around. Tick the ones you know.</p>
              <ul className="mt-2">{strange.map(row)}</ul>
            </div>
          )}
          <p className="text-[13.5px] text-mute">
            {data.kind === "smart"
              ? "This wallet has a smart account switched on, so Monad keeps 10 MON in it. Switch that off in your wallet app first if those should go too."
              : "MON goes last, because everything else needs it for fees. About 0.02 MON stay behind."}{" "}
            NFTs of other collections stay where they are. MON or tokens that are staked or lent out have to be taken out of that app first.
          </p>
          <Addr a={launch.treasury} name="Goes to: the treasury" />
          <label className="flex cursor-pointer items-start gap-3 text-[14.5px] text-dim">
            <input type="checkbox" className="mt-1" checked={sure} disabled={busy} onChange={(e) => setSure(e.target.checked)} />
            This is the right wallet, and everything ticked belongs in the treasury. Getting it out again takes two signatures.
          </label>
          <button type="button" className="btn btn-primary" disabled={!sure || busy || go.length === 0} aria-busy={busy} onClick={move}>
            {busy ? "Moving…" : `Move ${go.length === 1 ? "it" : `all ${go.length}`} into the treasury`}
          </button>
          <p className="text-[13.5px] text-mute">Your wallet asks {go.length === 1 ? "once" : `${go.length} times, once for each`}. Keep this page open until it is done.</p>
        </>
      )}
      <div aria-live="polite">{end && <Note tone={end.tone}>{end.text}</Note>}</div>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (token && !extra.includes(token)) setExtra([...extra, token]);
          setText("");
        }}
      >
        <label className="block text-[14px] text-dim">
          A token is missing? Paste its address
          <input className="input mono mt-1.5 text-[13px]" value={text} onChange={(e) => setText(e.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" aria-invalid={!!text && !token} />
        </label>
        <button className="btn btn-ghost btn-sm" disabled={!token || busy}>Look it up</button>
        {extra.length > 0 && <p className="text-[13px] text-mute">Tokens this wallet holds none of are not shown.</p>}
      </form>
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => disconnect()}>Disconnect this wallet</button>
    </div>
  );
}
