"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isAddressEqual, type Address } from "viem";
import { useAccount } from "wagmi";
import { api } from "@/lib/useSession";
import { short } from "@/lib/config";
import type { Holding, Holdings } from "@/lib/server/holders";
import { useMounted } from "@/lib/useMounted";

const FIRST = 10;
const deBank = (a: Address) => `https://debank.com/profile/${a.toLowerCase()}`;
/** 1,234 · 12.3 · 0.04 */
function mon(wei: string | bigint) {
  const n = Number(wei) / 1e18;
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : n >= 1 ? 1 : 2 });
}

/** what the treasury and every holder has in MON right now, each with its DeBank page */
export function Balances() {
  const { address } = useAccount();
  const mounted = useMounted();
  const [all, setAll] = useState(false);
  const { data, error } = useQuery({
    queryKey: ["dao", "balances"],
    queryFn: () => api<Holdings>("/api/dao/balances"),
    refetchInterval: 30_000,
  });
  const me = mounted && address ? address : null;
  const rows = data?.holders ?? [];
  const mine = me ? rows.findIndex((r) => isAddressEqual(r.wallet, me)) : -1;
  const shown = all ? rows : rows.slice(0, FIRST);
  const total = rows.reduce((s, r) => s + BigInt(r.mon), 0n);

  return (
    <section className="mt-20" aria-labelledby="dao-mon">
      <h2 id="dao-mon" className="t-h2">MON in the Cult</h2>
      <p className="t-body mt-3 max-w-[60ch]">
        What the treasury and every holder has in their wallet, read from Monad every 30 seconds. Open a wallet on DeBank to see everything else it holds.
      </p>

      {!data ? (
        <p className="mt-8 text-[16px] text-dim" role="status">{error ? "Couldn’t read the balances from Monad. Trying again by itself." : "Reading balances from Monad…"}</p>
      ) : (
        <>
          <dl className="mt-8 grid gap-4 sm:grid-cols-2">
            <Total label="Treasury" value={data.treasury ? mon(data.treasury.mon) : null} note="Opens once it owns the NFT contract">
              {data.treasury && <DeBank wallet={data.treasury.wallet} />}
            </Total>
            <Total label={`${rows.length} holders together`} value={mon(total)} />
          </dl>

          <div className="glass mt-4 rounded-[var(--r-lg)] px-4 py-2 sm:px-6">
            <table className="num w-full text-[15px]">
              <thead>
                <tr className="text-left text-[13px] text-mute">
                  <th scope="col" className="py-3 font-medium">Wallet</th>
                  <th scope="col" className="hidden py-3 text-right font-medium sm:table-cell">NFTs</th>
                  <th scope="col" className="py-3 text-right font-medium">MON</th>
                  <th scope="col" className="w-[92px] py-3"><span className="sr-only">DeBank</span></th>
                </tr>
              </thead>
              <tbody>
                {mine >= shown.length && <Row r={rows[mine]} rank={mine + 1} me />}
                {shown.map((r, i) => <Row key={r.wallet} r={r} rank={i + 1} me={i === mine} owner={data.owner === r.wallet} />)}
              </tbody>
            </table>
          </div>
          {rows.length > FIRST && (
            <button type="button" className="btn btn-ghost mt-5" onClick={() => setAll(!all)} aria-expanded={all}>
              {all ? "Show the top 10" : `Show all ${rows.length} wallets`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

function Total({ label, value, note, children }: { label: string; value: string | null; note?: string; children?: React.ReactNode }) {
  return (
    <div className="glass rounded-[var(--r-lg)] px-5 py-5 sm:px-6">
      <dt className="text-[14px] text-dim">{label}</dt>
      <dd className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        {value === null ? (
          <span className="text-[17px] text-dim">{note}</span>
        ) : (
          <span className="num font-[family-name:var(--display)] text-[34px] font-bold leading-tight">
            {value} <span className="text-[17px] font-semibold text-dim">MON</span>
          </span>
        )}
        {children}
      </dd>
    </div>
  );
}

function Row({ r, rank, me, owner }: { r: Holding; rank: number; me?: boolean; owner?: boolean }) {
  return (
    <tr className={`border-t border-line ${me ? "font-semibold text-[var(--gold-hi)]" : ""}`}>
      <td className="py-1">
        <span className="mr-3 inline-block w-7 text-right text-mute">{rank}</span>
        <span className="mono">{short(r.wallet)}</span>
        {(me || owner) && <span className="ml-2 inline-block text-[13px] text-dim">{me ? "You" : "Simp Cult team"}</span>}
      </td>
      <td className="hidden py-1 text-right text-dim sm:table-cell">{r.nfts}</td>
      <td className="py-1 text-right font-semibold">{mon(r.mon)}</td>
      <td className="py-1 text-right"><DeBank wallet={r.wallet} /></td>
    </tr>
  );
}

function DeBank({ wallet }: { wallet: Address }) {
  return (
    <a className="link inline-flex min-h-11 items-center text-[14px] font-normal" href={deBank(wallet)} target="_blank" rel="noreferrer" aria-label={`${short(wallet)} on DeBank`}>
      DeBank
    </a>
  );
}
