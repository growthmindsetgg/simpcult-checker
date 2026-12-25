"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { formatUnits } from "viem";
import { explorerAddress } from "@/lib/config";
import { api } from "@/lib/useSession";
import type { TreasuryHoldings } from "@/lib/server/treasuryHoldings";
import { DebankLink } from "./Debank";
import { NftValue } from "./NftValue";
import { Blank } from "./Waiting";

export type Holds = Extract<TreasuryHoldings, { total: string }>;

/** an amount for reading, from wei: 1,234 · 12.3 · 0.04 · under 0.01 */
function num(wei: string, decimals = 18) {
  const n = Number(formatUnits(BigInt(wei), decimals));
  if (n > 0 && n < 0.01) return "under 0.01";
  return n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : n >= 1 ? 1 : 2 });
}
/** a price for one coin can be tiny, so it keeps four figures: 0.007897 */
const each = (wei: string) => Number(formatUnits(BigInt(wei), 18)).toLocaleString("en-US", { maximumSignificantDigits: 4 });
/** the same amount in dollars; null while nobody says what a MON costs */
function dollars(wei: string, h: Holds) {
  if (!h.dollar) return null;
  const n = Number(formatUnits(BigInt(wei), 18)) * h.dollar.usd;
  if (n > 0 && n < 0.01) return "under $0.01";
  const cents = n < 1000 ? 2 : 0;
  return n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents, maximumFractionDigits: cents });
}
const time = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = (at: number) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

/** what the official treasury holds and what it is worth, read by the site's server */
export const useWorth = () =>
  useQuery({
    queryKey: ["dao", "balances"],
    queryFn: () => api<TreasuryHoldings>("/api/dao/balances"),
    refetchInterval: 30_000,
  });

/** what the Simp Cult treasury holds, and what each part is worth in dollars and MON */
export function Balances() {
  const { data, errorUpdateCount } = useWorth();
  return (
    <section className="mt-20" aria-labelledby="dao-treasury">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <h2 id="dao-treasury" className="t-h2">What the treasury holds</h2>
        {data?.treasury !== null && <Link href="/treasury" className="btn btn-ghost btn-sm pointer-coarse:h-11">Open the treasury</Link>}
      </div>
      <p className="t-body mt-3 max-w-[60ch]">The MON, coins and NFTs in the Simp Cult treasury, and what they are worth in dollars and MON.</p>
      {!data ? (
        <WorthWaiting failed={errorUpdateCount > 0} />
      ) : data.treasury === null ? (
        <NotYet />
      ) : (
        <Worth h={data} />
      )}
    </section>
  );
}

/** before the treasury owns the NFT contract there is no wallet to show, only what will be here */
function NotYet() {
  const soon = [
    ["MON", "How much it has"],
    ["Coins", "Each coin, and its value"],
    ["NFTs", "Each NFT by name, and its value when it has a price"],
    ["Total", "Everything with a price, added up in dollars and MON"],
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

/** the same cards while the server reads them, so nothing below moves when the numbers arrive */
export function WorthWaiting({ failed }: { failed: boolean }) {
  return (
    <div className="mt-8 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr]">
      <div className="glass min-h-[304px] min-w-0 rounded-[var(--r-lg)] px-5 py-5 sm:min-h-[202px] sm:px-6 lg:min-h-[252px]">
        <p className={`text-[14px] ${failed ? "text-bad" : "text-dim"}`} role="status">
          {failed ? "Couldn’t read the treasury from Monad. Trying again by itself." : "Reading the treasury from Monad…"}
        </p>
        <Blank className="mt-3 h-8 w-56 max-w-full" />
        <div className="mt-8 space-y-6 border-t border-line pt-6">
          <Blank className="h-3.5 w-full" />
          <Blank className="h-3.5 w-full" />
        </div>
      </div>
      <div className="min-w-0 lg:row-span-2 lg:h-full"><NftValue /></div>
      <div className="grid min-w-0 items-start gap-4">
        <Card title="MON and coins">{[0, 1, 2, 3, 4].map((i) => <BlankRow key={i} />)}<BlankRow more /></Card>
        <Card title="NFTs"><BlankRow more /></Card>
        <div className="h-[137px] sm:h-[91px]" />
      </div>
    </div>
  );
}

/** `more`: with a line under it that opens a list */
const BlankRow = ({ more }: { more?: boolean }) => (
  <li className={`border-t border-line py-4 ${more ? "h-[101px]" : "h-[73px]"}`} aria-hidden>
    <div className="flex justify-between gap-4"><Blank className="h-4 w-32" /><Blank className="h-4 w-20" /></div>
    <div className="mt-3 flex justify-between gap-4"><Blank className="h-3 w-44" /><Blank className="h-3 w-14" /></div>
  </li>
);

/** the whole value, its two parts, and every coin and NFT in it */
export function Worth({ h }: { h: Holds }) {
  const left = [h.unpriced.nfts && many(h.unpriced.nfts, "NFT"), h.unpriced.coins && many(h.unpriced.coins, "coin")].filter(Boolean).join(" and ");
  // a coin nobody checked and nobody can price gets no line of its own
  const shown = h.coins.filter((c) => !c.other || c.value !== null);
  const rest = h.coins.filter((c) => c.other && c.value === null);
  const [floor, sales] = [h.nfts.some((n) => n.basis === "floor"), h.nfts.some((n) => n.basis === "sales")];
  const all = dollars(h.total, h);
  return (
    // on a wide screen the NFT's value stands beside everything; on a phone it comes right after the total
    <div className="mt-8 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr]">
      <div className="glass min-w-0 rounded-[var(--r-lg)] px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0">
            <p className="text-[14px] text-dim">Everything together, about</p>
            <p className="num mt-1 flex flex-wrap items-baseline gap-x-3 font-[family-name:var(--display)] text-[34px] font-bold leading-tight [overflow-wrap:anywhere]">
              {all && <span>{all}</span>}
              <span className={all ? "text-[22px] text-dim" : undefined}>
                {num(h.total)} <span className="text-[17px] font-semibold text-dim">MON</span>
              </span>
            </p>
          </div>
          <DebankLink wallet={h.treasury} />
        </div>
        {h.split && (
          <dl className="mt-4 grid gap-x-8 border-t border-line sm:grid-cols-2 lg:grid-cols-1">
            <Part name="MON and coins" wei={h.split.coins} h={h} />
            <Part name="NFTs" wei={h.split.nfts} h={h} />
          </dl>
        )}
        {left && <p className="mt-1 text-[14.5px] text-dim">Not in the total: {left} without a price.</p>}
        {h.unread.length > 0 && <p className="mt-1 text-[14.5px] text-warn">Couldn’t read just now, so not shown: {h.unread.join(", ")}.</p>}
      </div>

      <div className="min-w-0 lg:row-span-2 lg:h-full">
        <NftValue h={h} />
      </div>

      <div className="grid min-w-0 items-start gap-4">
        <Card title="MON and coins">
          <Row h={h} name="MON" value={h.mon} />
          {h.wmon !== "0" && <Row h={h} name="Wrapped MON" note="Always worth the same as MON" value={h.wmon} />}
          {shown.map((c) => (
            <Row
              key={c.address}
              h={h}
              name={nameOf(c)}
              url={c.url ?? explorerAddress(c.address)}
              note={`${num(c.amount, c.decimals)} ${c.ticker.startsWith("0x") ? "coins" : c.ticker}${c.price ? ` at ${each(c.price)} MON` : ""}${c.capped ? ", counted up to a tenth of the MON in its pool" : ""}`}
              value={c.value}
            />
          ))}
          {!h.coins.length && <None>No other coins right now.</None>}
          {rest.length > 0 && (
            <Row h={h} name={many(rest.length, shown.length ? "other coin" : "coin")} note="Nobody trades enough of them for a price we trust" value={null}>
              <details className="mt-1.5 text-[14px]">
                <summary className="link tap cursor-pointer">Show them</summary>
                <ul className="num mt-2 space-y-1.5 text-dim">
                  {rest.map((c) => (
                    <li key={c.address} className="[overflow-wrap:anywhere]">
                      <a className="link tap" href={explorerAddress(c.address)} target="_blank" rel="noreferrer">{nameOf(c)}</a>: {num(c.amount, c.decimals)}
                    </li>
                  ))}
                </ul>
              </details>
            </Row>
          )}
        </Card>
        <Card title="NFTs">
          {h.nfts.map((n) => (
            <Row
              key={n.address}
              h={h}
              name={n.name}
              url={n.url}
              note={`${many(n.count, "NFT")}${n.price ? (n.basis === "floor" ? ` at the cheapest listing, ${num(n.price)} MON` : ` at about ${num(n.price)} MON each`) : ""}${n.soldAt ? `, last sold ${day(n.soldAt)}` : ""}`}
              value={n.value}
            >
              <Names name={n.name} ids={n.ids} count={n.count} />
            </Row>
          ))}
          {!h.nfts.length && <None>No NFTs right now.</None>}
        </Card>
      <p className="mt-1 max-w-[72ch] text-[14px] leading-relaxed text-mute">
        Estimates: coins at their pool price (<a className="link" href="https://dexscreener.com/monad" target="_blank" rel="noreferrer">DEX Screener</a>), NFTs at{" "}
        {floor && "the cheapest one of their collection for sale on OpenSea"}
        {floor && sales && ", or without one at "}
        {(sales || !floor) && "the middle price of their latest sales on OpenSea (up to nine), read from Monad"}. Selling many at once would bring less.
        {h.dollar && ` 1 MON is ${price(h.dollar.usd)} (${h.dollar.source}).`} Balances from {time(h.at)}{h.pricedAt ? `, prices from ${time(h.pricedAt)}` : ""}. DeBank doesn’t
        count NFTs, so its own total is different.
      </p>
      </div>
    </div>
  );
}

const price = (usd: number) => usd.toLocaleString("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 4 });
/** a coin without a name we can show goes by its address */
const nameOf = (c: { name: string }) => (c.name.startsWith("0x") ? `Coin ${c.name}` : c.name);

function Part({ name, wei, h }: { name: string; wei: string; h: Holds }) {
  const usd = dollars(wei, h);
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line py-3 last:border-b-0 sm:max-lg:border-b-0">
      <dt className="text-[14.5px] text-dim">{name}</dt>
      <dd className="num text-right text-[16px] font-semibold">
        {usd && <>{usd} <span className="font-normal text-mute">·</span> </>}
        {num(wei)} <span className="text-[13px] font-normal text-dim">MON</span>
      </dd>
    </div>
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
function Row({ h, name, note, value, url, children }: { h: Holds; name: string; note?: string; value: string | null; url?: string; children?: ReactNode }) {
  const usd = value === null ? null : dollars(value, h);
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
      {(note || usd) && (
        <div className="num mt-0.5 flex items-baseline justify-between gap-4 text-[14px] text-dim">
          <p className="min-w-0 [overflow-wrap:anywhere]">{note}</p>
          {usd && <p className="shrink-0 text-right">{usd}</p>}
        </div>
      )}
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
