"use client";

import { Fragment, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { formatUnits } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { eligibleNfts } from "@/lib/eligible";
import { GOAL, nftValue, QUALITY_FACTOR, WINDOW_DAYS, YEARS } from "@/lib/nftValue";
import type { MonadSize } from "@/lib/server/monadSize";
import type { ShopIncome } from "@/lib/server/shopIncome";
import { api } from "@/lib/useSession";
import type { Holds } from "./Balances";
import { Rolling } from "./Rolling";

/** the name the holdings give our own collection when it can't be read */
const CULT = eligibleNfts().find((n) => n.address?.toLowerCase() === NFT_ADDRESS.toLowerCase())?.name ?? "";

const usd = (n: number, digits = 2) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
/** $628.1 million · $1.24 billion */
const big = (n: number) => (n >= 1e9 ? `${usd(n / 1e9)} billion` : `${usd(n / 1e6, 1)} million`);
const count = (n: number) => n.toLocaleString("en-US");
const time = (at: number) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** 1,215 MON; the cents of a small amount */
const inMon = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 100 ? 0 : 2 });
const plural = (n: number, one: string) => `${count(n)} ${one}${n === 1 ? "" : "s"}`;

type Size = MonadSize & { income: ShopIncome | null };

/**
 * What one NFT is worth by the cult's own formula, in dollars and MON, with every step of the sum and where its
 * figures come from. The big figure counts shop sales that haven't happened yet, so it is called a projection and
 * says what it rests on. Without `h` (the treasury is still being read) and until
 * Monad's figures are there, the same card with "…" in it.
 */
export function NftValue({ h }: { h?: Holds }) {
  const { data: size, errorUpdateCount } = useQuery({
    queryKey: ["dao", "chain"],
    queryFn: () => api<Size>("/api/dao/chain"),
    refetchInterval: 60_000,
  });
  const mon = h?.dollar?.usd ?? null;
  const dollars = (wei: string) => Number(formatUnits(BigInt(wei), 18)) * (mon ?? 0);
  const treasury = !h || mon === null ? null : dollars(h.total);
  const mine = h?.nfts.find((n) => n.address.toLowerCase() === NFT_ADDRESS.toLowerCase());
  const own = { count: Number(mine?.count ?? 0), value: dollars(mine?.value ?? "0") };
  const ownUnread = !!h && !mine && h.unread.includes(CULT);
  const [tvl, cap] = [size?.tvl ?? null, size?.cap ?? null];
  const income = size?.income ?? null;
  const v = treasury !== null && mon && !ownUnread && tvl && cap ? nftValue({ treasury, own, tvl: tvl.usd, cap: cap.usd, mon, income }) : null;
  const p = v?.projected ?? null;
  // the treasury's own NFTs aren't in the sum, so it doesn't matter when only they have no price
  const partial = !!h && (h.unpriced.nfts > (mine && mine.value === null ? own.count : 0) || h.unread.length > 0);
  const missing =
    h && treasury === null ? "the dollar price of MON" : ownUnread ? "the treasury’s own NFTs" : errorUpdateCount > 0 && !size ? "Monad’s figures" : size && !tvl ? "Monad’s TVL" : size && !cap ? "MON’s market cap" : null;
  const reading = !v && !missing;
  const each = p?.each ?? v?.each;
  const eachMon = each !== undefined && mon ? count(Math.round(each / mon)) : null;
  const share = p ? (p.needed > 0 ? Math.min(1, income!.mon / p.needed) : 1) : 0;
  const span = p ? (p.days >= WINDOW_DAYS ? `the last ${WINDOW_DAYS} days` : p.days <= 1 ? "its first day" : `${p.days.toFixed(1)} days`) : "";

  return (
    <aside className="glass overflow-hidden rounded-[var(--r-lg)]" aria-labelledby="nft-value">
      <div className="px-5 pb-6 pt-5 sm:px-6">
        <p className="flex items-center gap-2 text-[13.5px] text-dim">
          <span className="size-2 rounded-full bg-[var(--gold-hi)] motion-safe:animate-pulse" aria-hidden />
          Live, from the treasury, the shop and Monad
        </p>
        <h3 id="nft-value" className="t-h3 mt-3 text-[17px]">{v && !p ? "Value per NFT without future income" : "Projected value per NFT"}</h3>
        <p className="num mt-2 min-h-[52px] font-[family-name:var(--display)] text-[52px] font-bold text-[var(--gold-hi)]">
          {each !== undefined ? <Rolling text={usd(each)} /> : <span className="text-[17px] font-semibold text-dim" role="status">{missing ? `Waiting for ${missing}…` : "Working it out…"}</span>}
        </p>
        {(v || reading) && (
          <>
            <p className="num mt-1 min-h-[28px] font-[family-name:var(--display)] text-[28px] font-bold">{eachMon ? <><Rolling text={eachMon} /> MON</> : <span className="text-dim">… MON</span>}</p>
            <p className="num mt-2 text-[14.5px] text-dim">for each of the {v?.outside ?? "…"} NFTs outside the treasury</p>
          </>
        )}
        {p && income && (
          <p className="mt-3 text-[14.5px] leading-relaxed">
            {income.mon > 0
              ? `Projected from ${inMon(income.mon)} MON of shop sales in ${span}, paid by ${plural(income.buyers, "wallet")}. It assumes sales keep this pace for three years, and falls if they slow.`
              : `The shop has sold nothing in ${p.days >= WINDOW_DAYS ? span : "the days since it opened"}, so there is no income to project.`}
          </p>
        )}
        {v && !p && <p className="mt-3 text-[14.5px] leading-relaxed text-warn">The shop’s income can’t be read right now, so nothing is projected from it.</p>}

        <dl className="mt-5 flex items-baseline justify-between gap-4 border-t border-line pt-4">
          <dt className="text-[14.5px] text-dim">Treasury value</dt>
          <dd className="num text-right">
            {treasury === null ? (
              <span className="text-[14.5px] font-semibold text-dim">{h ? "No dollar price right now" : "Reading it…"}</span>
            ) : (
              <span className="block font-[family-name:var(--display)] text-[26px] font-bold"><Rolling text={usd(treasury)} /></span>
            )}
            {h && <span className="mt-1.5 block text-[14.5px] font-semibold text-dim">{count(Math.round(Number(formatUnits(BigInt(h.total), 18))))} MON</span>}
          </dd>
        </dl>
        {partial && <p className="mt-3 text-[14px] text-warn">Part of the treasury has no price right now, so these numbers are lower than usual.</p>}
      </div>

      {(p || reading) && (
        <div className="border-t border-line px-5 py-5 sm:px-6">
          <div className="flex items-baseline justify-between gap-4 text-[15px]">
            <h4 id="nft-goal" className="font-semibold">Goal: ${GOAL}</h4>
            <span className="num font-semibold">{p ? `${Math.floor(share * 100)}%` : "…"}</span>
          </div>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--line)]" role="progressbar" aria-labelledby="nft-goal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(share * 100)}>
            <span className="block h-full rounded-full bg-[var(--gold-hi)] transition-[width] duration-1000" style={{ width: `${share * 100}%` }} />
          </div>
          <p className="num mt-3 text-[14px] leading-relaxed text-dim">
            {p && income
              ? p.needed > 0
                ? `${inMon(income.mon)} of the ${inMon(Math.ceil(p.needed))} MON the shop has to sell for in ${WINDOW_DAYS} days. This bar counts real sales only.`
                : `The treasury and the Monad score reach $${GOAL} without any shop sales.`
              : "…"}
          </p>
        </div>
      )}

      {(v || reading) && (
        <div className="border-t border-line px-5 pb-6 pt-5 sm:px-6">
          <h4 className="text-[15px] font-semibold">How it adds up</h4>
          <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
            {v && [["var(--gold)", v.treasury], ["var(--lav)", v.score], ["var(--gold-hi)", p?.income ?? 0]].map(([colour, part]) => (
              <span key={colour} className="transition-[flex-grow] duration-1000" style={{ background: colour as string, flexGrow: (part as number) / (p?.sum ?? v.base) }} />
            ))}
          </div>
          <dl className="mt-3 text-[14.5px]">
            <Line name="Treasury" dot="var(--gold)" value={v ? usd(v.treasury) : "…"}>
              <Sum
                rows={[
                  ["Everything in it", treasury === null ? "…" : usd(treasury)],
                  [`Its own ${own.count || ""} Simp Cult NFTs`.replace("  ", " "), v ? (mine && mine.value === null ? "no price" : `− ${usd(own.value)}`) : "…"],
                ]}
              />
            </Line>
            <Line name="Monad score" dot="var(--lav)" value={v ? `+ ${usd(v.score)}` : "…"}>
              <Sum
                rows={[
                  ["TVL", tvl ? big(tvl.usd) : "…"],
                  ["MON market cap", cap ? `+ ${big(cap.usd)}` : "…"],
                  ["Quality Chain Factor", `÷ ${count(QUALITY_FACTOR)}`],
                ]}
              />
            </Line>
            {(p || reading) && (
              <Line name={`Projected income, ${YEARS} years`} dot="var(--gold-hi)" value={p ? `+ ${usd(p.income)}` : "…"}>
                <Sum
                  rows={[
                    [`Sold in ${span || "…"}`, p ? `${inMon(income!.mon)} MON` : "…"],
                    [`${WINDOW_DAYS} days at this pace`, p ? `${inMon(p.monthly)} MON` : "…"],
                    ["A year (× 12)", p ? `${inMon(p.yearly)} MON` : "…"],
                    [`${YEARS} years (× ${YEARS})`, p ? `${inMon(p.yearly * YEARS)} MON` : "…"],
                    ["Price of a MON", p ? `× ${usd(mon!, 5)}` : "…"],
                  ]}
                />
              </Line>
            )}
            <Line name="Together" value={v ? usd(p?.sum ?? v.base) : "…"} />
            <Line name="NFTs outside the treasury" value={`÷ ${v?.outside ?? "…"}`} />
            <Line name={v && !p ? "Per NFT" : "Projected per NFT"} value={each !== undefined ? `${usd(each)} · ${eachMon} MON` : "…"} strong />
          </dl>
          <p className="mt-4 text-[13.5px] leading-relaxed text-mute">
            This is the cult’s own estimate, not a price anyone pays and not a promise. Holding an NFT gives no right to payouts. The Monad score measures the chain and isn’t money in the treasury. Payments by the team’s own wallets don’t count as sales. TVL from{" "}
            <a className="link" href="https://defillama.com/chain/monad" target="_blank" rel="noreferrer">{tvl?.source ?? "DefiLlama"}</a>, market cap from {cap?.source ?? "…"}, read at {tvl && cap ? time(Math.min(tvl.at, cap.at)) : "…"}
            {income ? `; shop sales read on Monad at ${time(income.at)}` : ""}.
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
        <dd className={`num shrink-0 whitespace-nowrap text-right font-semibold ${strong ? "text-[var(--gold-hi)]" : ""}`}>{value}</dd>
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
