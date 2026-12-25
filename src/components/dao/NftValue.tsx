"use client";

import { Fragment, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatUnits } from "viem";
import { nftValue, QUALITY_FACTOR, SUPPLY } from "@/lib/nftValue";
import type { MonadSize } from "@/lib/server/monadSize";
import { api } from "@/lib/useSession";
import type { Holds } from "./Balances";
import { Rolling } from "./Rolling";

const usd = (n: number, digits = 2) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
/** $628.1 million · $1.24 billion */
const big = (n: number) => (n >= 1e9 ? `${usd(n / 1e9)} billion` : `${usd(n / 1e6, 1)} million`);
const count = (n: number) => n.toLocaleString("en-US");
const time = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/**
 * What one NFT is worth by the cult's own formula, with every step of the sum and where its figures come from.
 * Without `h` (the treasury is still being read) and until Monad's figures are there, the same card with "…" in it.
 */
export function NftValue({ h }: { h?: Holds }) {
  const { data: size, errorUpdateCount } = useQuery({
    queryKey: ["dao", "chain"],
    queryFn: () => api<MonadSize>("/api/dao/chain"),
    refetchInterval: 60_000,
  });
  const mon = h?.dollar?.usd ?? null;
  const treasury = !h || mon === null ? null : Number(formatUnits(BigInt(h.total), 18)) * mon;
  const [tvl, cap] = [size?.tvl ?? null, size?.cap ?? null];
  const v = treasury !== null && tvl && cap ? nftValue({ treasury, tvl: tvl.usd, cap: cap.usd }) : null;
  // its NFTs are most of what it holds: without their price the value is far too low, and says so
  const partial = !!h && (h.unpriced.nfts > 0 || h.unread.length > 0);
  const missing = h && treasury === null ? "the dollar price of MON" : errorUpdateCount > 0 && !size ? "Monad’s figures" : size && !tvl ? "Monad’s TVL" : size && !cap ? "MON’s market cap" : null;
  const reading = !v && !missing;

  return (
    <aside className="glass overflow-hidden rounded-[var(--r-lg)] [@media(min-width:1024px)_and_(min-height:1000px)]:sticky [@media(min-width:1024px)_and_(min-height:1000px)]:top-[calc(6rem_+_var(--offer-strip,0px))]" aria-labelledby="nft-value">
      <div className="px-5 pb-6 pt-5 sm:px-6">
        <p className="flex items-center gap-2 text-[13.5px] text-dim">
          <span className="size-2 rounded-full bg-[var(--gold-hi)] motion-safe:animate-pulse" aria-hidden />
          Live, from the treasury and Monad
        </p>
        <h3 id="nft-value" className="t-h3 mt-3 text-[17px]">Intrinsic value per NFT</h3>
        <p className="num mt-2 min-h-[52px] font-[family-name:var(--display)] text-[52px] font-bold text-[var(--gold-hi)]">
          {v ? <Rolling text={usd(v.each)} /> : <span className="text-[17px] font-semibold text-dim" role="status">{missing ? `Waiting for ${missing}…` : "Working it out…"}</span>}
        </p>
        {(v || reading) && <p className="num mt-1.5 text-[14.5px] text-dim">About {v && mon ? (v.each / mon).toLocaleString("en-US", { maximumFractionDigits: 0 }) : "…"} MON for each of the {SUPPLY}</p>}

        <p className="mt-6 text-[14px] text-dim">Treasury value</p>
        <p className="num mt-1.5 min-h-[30px] font-[family-name:var(--display)] text-[30px] font-bold">
          {treasury === null ? <span className="text-[17px] font-semibold text-dim">{h ? "No dollar price right now" : "Reading it…"}</span> : <Rolling text={usd(treasury)} />}
        </p>
        {partial && <p className="mt-2 text-[14px] text-warn">Part of the treasury has no price right now, so both numbers are lower than usual.</p>}
      </div>

      {(v || reading) && (
        <div className="border-t border-line px-5 pb-6 pt-5 sm:px-6">
          <h4 className="text-[15px] font-semibold">How it adds up</h4>
          <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
            <span className="bg-[var(--gold)] transition-[flex-grow] duration-1000" style={{ flexGrow: v ? (treasury ?? 0) / v.sum : 0 }} />
            <span className="bg-[var(--lav)] transition-[flex-grow] duration-1000" style={{ flexGrow: v ? v.score / v.sum : 0 }} />
          </div>
          <dl className="mt-3 text-[14.5px]">
            <Line name="Treasury" dot="var(--gold)" value={treasury === null ? "…" : usd(treasury)} />
            <Line name="Monad score" dot="var(--lav)" value={v ? `+ ${usd(v.score)}` : "…"}>
              <Sum
                rows={[
                  ["TVL", tvl ? big(tvl.usd) : "…"],
                  ["MON market cap", cap ? `+ ${big(cap.usd)}` : "…"],
                  ["Quality Chain Factor", `÷ ${count(QUALITY_FACTOR)}`],
                ]}
              />
            </Line>
            <Line name="Together" value={v ? usd(v.sum) : "…"} />
            <Line name="NFTs in the collection" value={`÷ ${SUPPLY}`} />
            <Line name="Per NFT" value={v ? usd(v.each) : "…"} strong />
          </dl>
          <p className="mt-4 text-[13.5px] leading-relaxed text-mute">
            This is the cult’s own yardstick, not a price anyone pays. The Monad score measures the chain and isn’t money in the treasury. TVL from{" "}
            <a className="link" href="https://defillama.com/chain/monad" target="_blank" rel="noreferrer">{tvl?.source ?? "DefiLlama"}</a>, market cap from {cap?.source ?? "…"}, read at {tvl && cap ? time(Math.min(tvl.at, cap.at)) : "…"}.
          </p>
        </div>
      )}
    </aside>
  );
}

function Line({ name, value, dot, strong, children }: { name: string; value: string; dot?: string; strong?: boolean; children?: ReactNode }) {
  return (
    <div className="border-t border-line py-2.5 first:border-t-0">
      <div className="flex items-baseline justify-between gap-4">
        <dt className={strong ? "font-semibold" : "text-dim"}>
          {dot && <span className="mr-2 inline-block size-2 rounded-full" style={{ background: dot }} aria-hidden />}
          {name}
        </dt>
        <dd className={`num text-right font-semibold ${strong ? "text-[var(--gold-hi)]" : ""}`}>{value}</dd>
      </div>
      {children}
    </div>
  );
}

function Sum({ rows }: { rows: [string, string][] }) {
  return (
    <dd className="num mt-1.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 pl-4 text-[13.5px] text-mute">
      {rows.map(([name, value]) => (
        <Fragment key={name}>
          <span>{name}</span>
          <span className="text-right">{value}</span>
        </Fragment>
      ))}
    </dd>
  );
}
