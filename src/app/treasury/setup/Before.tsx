"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isAddressEqual, zeroAddress, type Address } from "viem";
import { useAccount } from "wagmi";
import { Icon } from "@/components/Icon";
import { Addr, Copy, Note } from "@/components/treasury/Bits";
import type { Ask } from "@/components/treasury/Confirm";
import { WalletList } from "@/components/wallet/WalletModal";
import { NFT_ADDRESS } from "@/lib/config";
import { useMonad } from "@/lib/treasury/hooks";
import { provesKey } from "@/lib/treasury/wire";
import { api, humanError } from "@/lib/useSession";
import { random, RESERVED, type Saved } from "./saved";

type Save = (change: Partial<Saved>) => boolean;

/** asks for a wallet, or for the right one; nothing at all once that is connected */
export function NeedWallet({ who, name = "main wallet" }: { who: Address | readonly Address[]; name?: string }) {
  const { address } = useAccount();
  const right = Array.isArray(who) ? (who as readonly Address[]) : [who as Address];
  if (!address) return <WalletList showSend={false} />;
  if (right.some((a) => isAddressEqual(a, address))) return null;
  return (
    <div className="space-y-3">
      <Note>Another wallet is connected. Switch to the {name} in your wallet app.</Note>
      <Addr a={address} name="Connected now" />
      {right.map((a) => <Addr key={a} a={a} name={`Needed: ${name}`} />)}
    </div>
  );
}

export function Connect({ main }: { main: Address }) {
  return (
    <>
      <p className="text-[14.5px] text-dim">This is the wallet that owns the Simp Cult NFT contract today. Read from the chain:</p>
      <p className="mono break-all text-[13.5px]">{main}</p>
      <NeedWallet who={main} />
    </>
  );
}

export function Keys({ main, saved, save }: { main: Address; saved: Saved; save: Save }) {
  const client = useMonad();
  const [roles, setRoles] = useState<Record<Address, "second" | "backup" | "none">>({});
  const [same, setSame] = useState(false);
  const [alone, setAlone] = useState(false);
  const link = `${location.origin}/treasury/key?main=${main}&code=${saved.code}`;
  const { data: keys, error } = useQuery({
    queryKey: ["setup", "keys", saved.code, main],
    refetchInterval: 4_000,
    queryFn: async () => {
      const { keys } = await api<{ keys: { address: Address; signature: `0x${string}` }[] }>(`/api/treasury/keys?code=${saved.code}`);
      const good: Address[] = [];
      for (const k of keys) {
        if (isAddressEqual(k.address, main) || !(await provesKey(main, k.address, k.signature))) continue;
        const code = await client.getCode({ address: k.address });
        // a contract can't sign for the treasury; a wallet with a delegation (EIP-7702) still can
        if (code && code !== "0x" && !code.startsWith("0xef0100")) continue;
        good.push(k.address);
      }
      return good;
    },
  });
  const list = keys ?? [];
  const role = (a: Address, i: number) => roles[a] ?? (i === 0 ? "second" : i === 1 ? "backup" : "none");
  const pick = (r: string) => list.filter((a, i) => role(a, i) === r);
  const second = pick("second");
  const backup = pick("backup");
  // a new key on the list has to be looked at again
  const seen = list.join();
  const [ticked, setTicked] = useState(seen);
  if (ticked !== seen) {
    setTicked(seen);
    setSame(false);
  }

  return (
    <>
      <p className="text-[14.5px] text-dim">
        The treasury needs two signatures for everything: the main wallet and one of these keys. Open this link on another device, in a new wallet with
        its own secret phrase. Do it twice: once for the second key and once for a backup key, in case you lose the second one.
      </p>
      <div className="rounded-[var(--r-lg)] border border-line bg-bg-2 p-4">
        <p className="mono break-all text-[13px]">{link}</p>
        <p className="mt-3 flex flex-wrap items-center gap-3">
          <Copy text={link} label="Copy the link" />
          <a className="link tap inline-flex items-center gap-1 text-[13px]" href={link} target="_blank" rel="noreferrer">
            Open it here <Icon name="external" className="h-3 w-3" />
          </a>
        </p>
      </div>
      <p className="text-[13px] text-mute">
        Send the link only to yourself. The site never sees a key or a secret phrase. If something goes wrong with it,{" "}
        <button type="button" className="link tap" onClick={() => save({ code: random(16).slice(2) })}>make a new link</button> and sign again with that one.
      </p>

      <div aria-live="polite" className="space-y-4">
        {error && <Note tone="bad">{humanError(error)}</Note>}
        {list.length === 0 ? (
          <p className="flex items-center gap-2 text-[14px] text-mute">
            <Icon name="spinner" className="h-4 w-4 animate-spin" /> Waiting for the first key to sign…
          </p>
        ) : (
          list.map((a, i) => (
            <fieldset key={a} className="rounded-[var(--r-lg)] border border-line p-4">
              <legend className="sr-only">Key {a}</legend>
              <Addr a={a} name="This key has signed" />
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-[14px]">
                {(["second", "backup", "none"] as const).map((r) => (
                  <label key={r} className="tap inline-flex cursor-pointer items-center gap-2">
                    <input type="radio" name={`role-${a}`} checked={role(a, i) === r} onChange={() => { setRoles((x) => ({ ...x, [a]: r })); setSame(false); }} />
                    {r === "second" ? "Second key" : r === "backup" ? "Backup key" : "Don't use"}
                  </label>
                ))}
              </div>
            </fieldset>
          ))
        )}
      </div>

      {second.length > 1 || backup.length > 1 ? <Note>Pick one key for each part.</Note> : null}
      {second.length === 1 && (
        <div className="space-y-3 text-[14px] text-dim">
          <label className="flex cursor-pointer items-start gap-2.5">
            <input type="checkbox" className="mt-1" checked={same} onChange={(e) => setSame(e.target.checked)} />
            I compared {backup.length ? "both addresses" : "the address"} with the other {backup.length ? "devices" : "device"}, letter by letter.
          </label>
          {backup.length === 0 && (
            <label className="flex cursor-pointer items-start gap-2.5 text-warn">
              <input type="checkbox" className="mt-1" checked={alone} onChange={(e) => setAlone(e.target.checked)} />
              Go on without a backup key. If the second key is lost, everything in the treasury is locked for good.
            </label>
          )}
        </div>
      )}
      <button
        type="button"
        className="btn btn-primary"
        disabled={second.length !== 1 || backup.length > 1 || !same || (backup.length === 0 && !alone)}
        onClick={() => save({ second: second[0], backup: backup[0], salt: undefined, launcher: undefined })}
      >
        Use {backup.length ? "these keys" : "this key"}
      </button>
    </>
  );
}

export function Create({ main, saved, save, ask }: { main: Address; saved: Saved; save: Save; ask: (a: Ask) => void }) {
  const [lib, setLib] = useState<typeof import("@/lib/treasury/launcher") | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    // 25 KB of contract code, only needed for this one step
    import("@/lib/treasury/launcher").then(setLib, () => setErr("Couldn't load the contracts. Reload the page."));
  }, []);
  const settings = useMemo(
    () => ({
      mainWallet: main,
      secondKey: saved.second!,
      backupKey: saved.backup ?? zeroAddress,
      nft: NFT_ADDRESS,
      keep: RESERVED,
      salt: saved.salt ?? random(32),
    }),
    [main, saved.second, saved.backup, saved.salt],
  );

  function create() {
    if (!lib) return;
    setErr(null);
    // kept first: if this page closes while the transaction is on its way, the next visit finds the treasury
    if (!save({ salt: settings.salt, launcher: lib.launcherAddress(settings) })) {
      setErr("This browser won't remember the setup (a private window?). Open the page in a normal window.");
      return;
    }
    ask({
      kind: "send",
      title: "Create the treasury",
      lines: [
        { tone: "plain", text: "Creates the treasury wallet, the agent that checks its signatures, the DAO and the NFT mover, all in one go." },
        { tone: "plain", text: `Every payment out will need the main wallet and ${saved.backup ? "the second or the backup key" : "the second key"}.` },
        { tone: "plain", text: "Nothing you own moves in this step." },
      ],
      toName: "The public contract deployer",
      tx: lib.launchTx(settings),
      from: main,
      done: "The treasury exists",
    });
  }

  return (
    <>
      <ul className="list-disc space-y-1.5 pl-5 text-[14.5px] text-dim">
        <li>The wallet is an official Safe, the most used shared wallet there is.</li>
        <li>The agent makes sure the main wallet signs everything, together with one other key.</li>
        <li>The DAO counts one vote per wallet that holds a Simp Cult NFT. A proposal needs 11 votes and more than half of them For.</li>
        <li>The mover can only send NFTs to the treasury, and never leaves fewer than {String(RESERVED)} in the main wallet.</li>
      </ul>
      <div className="space-y-4 rounded-[var(--r-lg)] border border-line bg-bg-2 p-4">
        <Addr a={main} name="Main wallet" />
        <Addr a={saved.second!} name="Second key" />
        {saved.backup ? <Addr a={saved.backup} name="Backup key" /> : <Note>No backup key. Losing the second key would lock the treasury.</Note>}
      </div>
      <p className="text-[14px] text-mute">None of this can be changed by the site later. The network fee is shown before your wallet opens.</p>
      <NeedWallet who={main} />
      {err && <Note tone="bad">{err}</Note>}
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn btn-primary" disabled={!lib} onClick={create}>Check and create</button>
        <button type="button" className="btn btn-ghost" onClick={() => save({ second: undefined, backup: undefined, salt: undefined, launcher: undefined })}>
          Change the keys
        </button>
      </div>
    </>
  );
}
