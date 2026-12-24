"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatUnits } from "viem";
import { api } from "@/lib/useSession";
import type { TreasuryHoldings } from "@/lib/server/treasuryHoldings";

type Holds = Extract<TreasuryHoldings, { total: string }>;

/** an amount for reading, from wei: 1,234 · 12.3 · 0.04 · under 0.01 */
function num(wei: string, decimals = 18) {
  const n = Number(formatUnits(BigInt(wei), decimals));
  if (n > 0 && n < 0.01) return "under 0.01";
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : n >= 1 ? 1 : 2 });
}
/** a price for one coin can be tiny, so it keeps four figures: 0.007897 */
const each = (wei: string) => Number(formatUnits(BigInt(wei), 18)).toLocaleString("en-US", { maximumSignificantDigits: 4 });
const time = (at: number) => new Date(at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const day = (at: number) => new Date(at).toLocaleDateString("en-US", { day: "numeric", month: "short" });
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/** what the Simp Cult treasury holds, and what each part is worth in MON */
export function Balances() {
  const { data, error } = useQuery({
    queryKey: ["dao", "balances"],
    queryFn: () => api<TreasuryHoldings>("/api/dao/balances"),
    refetchInterval: 30_000,
  });
  return (
    <section className="mt-20" aria-labelledby="dao-treasury">
      <h2 id="dao-treasury" className="t-h2">What the treasury holds</h2>
      <p className="t-body mt-3 max-w-[60ch]">The MON, meme coins and NFTs in the Simp Cult treasury, and what they are worth in MON.</p>
      {!data ? (
        <p className="mt-8 text-[16px] text-dim" role="status">{error ? "Couldn’t read the treasury from Monad. Trying again by itself." : "Reading the treasury from Monad…"}</p>
      ) : data.treasury === null ? (
        <NotYet />
      ) : (
        <Filled h={data} />
      )}
    </section>
  );
}

/** before the treasury owns the NFT contract there is no wallet to show, only what will be here */
function NotYet() {
  const soon = [
    ["MON", "How much it has"],
    ["Meme coins", "Each coin, and its value in MON"],
    ["NFTs", "Each NFT by name, and its value in MON when it has a price"],
    ["Total", "Everything with a price, added up in MON"],
  ];
  return (
    <div className="glass mt-8 rounded-[var(--r-lg)] px-5 py-6 sm:px-6">
      <span className="pill">Not open yet</span>
      <p className="mt-4 max-w-[60ch] text-[17px] leading-snug">The treasury opens once it owns the Simp Cult NFT contract. From then on, this fills in by itself:</p>
      <dl className="mt-5 grid gap-x-8 sm:grid-cols-2">
        {soon.map(([name, what]) => (
          <div key={name} className="border-t border-line py-3.5">
            <dt className="text-[15px] font-semibold">{name}</dt>
            <dd className="mt-0.5 text-[14.5px] text-dim">{what}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Filled({ h }: { h: Holds }) {
  const left = [h.unpriced.nfts && many(h.unpriced.nfts, "NFT"), h.unpriced.coins && many(h.unpriced.coins, "meme coin")].filter(Boolean).join(" and ");
  return (
    <>
      <div className="glass mt-8 rounded-[var(--r-lg)] px-5 py-5 sm:px-6">
        <p className="text-[14px] text-dim">Total, about</p>
        <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <p className="num font-[family-name:var(--display)] text-[34px] font-bold leading-tight [overflow-wrap:anywhere]">
            {num(h.total)} <span className="text-[17px] font-semibold text-dim">MON</span>
          </p>
          <a className="link inline-flex min-h-11 items-center text-[14px]" href={`https://debank.com/profile/${h.treasury.toLowerCase()}`} target="_blank" rel="noreferrer">
            See the wallet on DeBank
          </a>
        </div>
        {left && <p className="mt-1 text-[14.5px] text-dim">Not in the total: {left} without a price.</p>}
        {h.unread.length > 0 && <p className="mt-1 text-[14.5px] text-warn">Couldn’t read just now, so not shown: {h.unread.join(", ")}.</p>}
      </div>

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
        <Card title="MON and meme coins">
          <Row name="MON" value={h.mon} />
          {h.wmon !== "0" && <Row name="Wrapped MON" note="Always worth the same as MON" value={h.wmon} />}
          {h.coins.map((c) => (
            <Row key={c.address} name={c.name} url={c.url} note={`${num(c.amount, c.decimals)} ${c.ticker}${c.price ? ` at ${each(c.price)} MON` : ""}`} value={c.value} />
          ))}
          {!h.coins.length && <None>No meme coins right now.</None>}
        </Card>
        <Card title="NFTs">
          {h.nfts.map((n) => (
            <Row key={n.address} name={n.name} url={n.url} note={`${many(n.count, "NFT")}${n.price ? ` at about ${num(n.price)} MON each` : ""}${n.soldAt ? `, last sold ${day(n.soldAt)}` : ""}`} value={n.value}>
              <Names name={n.name} ids={n.ids} count={n.count} />
            </Row>
          ))}
          {!h.nfts.length && <None>No NFTs right now.</None>}
        </Card>
      </div>

      <p className="mt-5 max-w-[72ch] text-[14px] leading-relaxed text-mute">
        Estimates: meme coins at their pool price (<a className="link" href="https://dexscreener.com/monad" target="_blank" rel="noreferrer">DEX Screener</a>), NFTs at
        the middle price of their latest sales on OpenSea (up to nine), read from Monad. Selling many at once would bring less. Balances from {time(h.at)}{h.pricedAt ? `, prices from ${time(h.pricedAt)}` : ""}.
      </p>
    </>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="glass min-w-0 rounded-[var(--r-lg)] px-5 pb-2 pt-5 sm:px-6">
      <h3 className="t-h3 text-[17px]">{title}</h3>
      <ul className="mt-3">{children}</ul>
    </div>
  );
}

const None = ({ children }: { children: ReactNode }) => <li className="border-t border-line py-4 text-[15px] text-dim">{children}</li>;

/** one thing it holds: name on the left, worth on the right. `value` null: nobody we trust has a price */
function Row({ name, note, value, url, children }: { name: string; note?: string; value: string | null; url?: string; children?: ReactNode }) {
  return (
    <li className="border-t border-line py-3">
      <div className="flex items-baseline justify-between gap-4">
        <p className="min-w-0 text-[16px] font-semibold [overflow-wrap:anywhere]">
          {url ? <a className="link tap" href={url} target="_blank" rel="noreferrer">{name}</a> : name}
        </p>
        <p className="num shrink-0 text-right text-[16px] font-semibold">
          {value === null ? <span className="font-normal text-mute">No price</span> : <>{num(value)} <span className="text-[13px] font-normal text-dim">MON</span></>}
        </p>
      </div>
      {note && <p className="num mt-0.5 text-[14px] text-dim">{note}</p>}
      {children}
    </li>
  );
}

/** every NFT by name: a few are simply there, a long list opens on a tap */
function Names({ name, ids, count }: { name: string; ids: string[]; count: number }) {
  if (!ids.length) return <p className="mt-1.5 text-[14px] text-mute">Looking up which ones…</p>;
  const list = (
    <ul className="num mt-2 flex flex-wrap gap-1.5 text-[13.5px]">
      {ids.map((id) => <li key={id} className="rounded-[4px] border border-line px-2 py-1 text-dim">{name} #{id}</li>)}
      {count > ids.length && <li className="px-1 py-1 text-mute">and {(count - ids.length).toLocaleString("en-US")} more</li>}
    </ul>
  );
  if (ids.length <= 6) return list;
  return (
    <details className="mt-1.5 text-[14px]">
      <summary className="link tap cursor-pointer">Show their names</summary>
      <div className="max-h-80 overflow-y-auto" tabIndex={0} role="group" aria-label={`${name} names`}>{list}</div>
    </details>
  );
}
