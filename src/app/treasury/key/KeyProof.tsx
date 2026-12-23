"use client";

import { useState } from "react";
import { getAddress, isAddressEqual, type Address } from "viem";
import { useAccount, useDisconnect } from "wagmi";
import { Icon } from "@/components/Icon";
import { Addr, Note } from "@/components/treasury/Bits";
import { WalletList } from "@/components/wallet/WalletModal";
import { useSigner } from "@/lib/treasury/hooks";
import { keyMessage, provesKey } from "@/lib/treasury/wire";
import { useMounted } from "@/lib/useMounted";
import { api, humanError } from "@/lib/useSession";

export function KeyProof({ main, code }: { main: Address; code: string }) {
  const mounted = useMounted();
  const { address: raw } = useAccount();
  const { disconnect } = useDisconnect();
  const { signText } = useSigner();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<Address | null>(null);
  const address = raw && getAddress(raw);
  const isMain = !!address && isAddressEqual(address, main);

  async function prove() {
    if (!address) return;
    setErr(null);
    setBusy(true);
    try {
      const signature = await signText(keyMessage(main, address));
      if (!(await provesKey(main, address, signature))) throw new Error("This wallet can't be a treasury signer. It needs a normal wallet with its own key.");
      await api("/api/treasury/keys", { method: "POST", body: JSON.stringify({ code, main, address, signature }) });
      setSent(address);
    } catch (e) {
      setErr(humanError(e));
    }
    setBusy(false);
  }

  if (!mounted) return <div className="mt-10 h-64" />;
  return (
    <div className="mt-10 space-y-6">
      <div className="glass rounded-[var(--r-lg)] p-5 sm:p-6">
        <h2 className="t-h3 text-[19px]">Which wallet to use here</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-[14.5px] text-dim">
          <li>A new wallet with its own new secret phrase, best on another phone, another computer or a hardware wallet.</li>
          <li>Not &quot;Add account&quot; inside the wallet you already use. Those accounts share one secret phrase, so one leak would give away both keys.</li>
          <li>Write its secret phrase on paper and keep it apart from the other one. Never type it into a website, this one included. Nobody from Simp Cult will ask for it.</li>
        </ul>
      </div>

      <div className="glass rounded-[var(--r-lg)] p-5 sm:p-6" aria-live="polite">
        {sent && address && isAddressEqual(sent, address) ? (
          <div className="space-y-4">
            <h2 className="t-h3 flex items-center gap-2 text-[19px]"><Icon name="check" className="h-5 w-5 text-ok" /> This key works</h2>
            <p className="text-[14.5px] text-dim">Go back to the setup page. It shows an address there: check that it is this one, letter by letter.</p>
            <Addr a={address} />
          </div>
        ) : !address ? (
          <div className="space-y-4">
            <h2 className="t-h3 text-[19px]">Connect the new wallet</h2>
            <WalletList showSend={false} />
          </div>
        ) : (
          <div className="space-y-4">
            <h2 className="t-h3 text-[19px]">Sign with this wallet</h2>
            <Addr a={address} name="Connected" />
            {isMain && <Note tone="bad">This is the main wallet. The second key has to be another wallet. Switch account in your wallet app or disconnect.</Note>}
            <p className="text-[14.5px] text-dim">The signature only shows that this wallet can sign. It costs nothing and moves nothing.</p>
            {err && <Note tone="bad">{err}</Note>}
            <div className="flex flex-wrap gap-3">
              <button type="button" className="btn btn-primary" disabled={busy || isMain} onClick={prove}>
                {busy && <Icon name="spinner" className="h-4 w-4 animate-spin" />}
                {busy ? "Sign in your wallet" : "Sign"}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => disconnect()}>Use another wallet</button>
            </div>
          </div>
        )}
      </div>
      <Addr a={main} name="The main wallet it signs next to" />
    </div>
  );
}
