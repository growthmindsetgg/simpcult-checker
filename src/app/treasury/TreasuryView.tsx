"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { formatUnits, isAddressEqual } from "viem";
import { useAccount } from "wagmi";
import { useWorth, Worth } from "@/components/dao/Balances";
import { ActionFields, useDraft } from "@/components/treasury/ActionFields";
import { Addr, Fact, Note, roleOf } from "@/components/treasury/Bits";
import { Confirm, type Ask } from "@/components/treasury/Confirm";
import { WaitingList } from "@/components/treasury/Waiting";
import { WalletButton } from "@/components/wallet/WalletButton";
import { NFT_ADDRESS } from "@/lib/config";
import { usePassed, type Proposal } from "@/lib/dao";
import { actionCall, addSigner, carryOut, changeMainWallet, KIND, marks, parseAddress, removeSigner, replaceSigner, testCall } from "@/lib/treasury/actions";
import { mon } from "@/lib/treasury/check";
import { useBalances, useNfts } from "@/lib/treasury/holdings";
import { nextNonce, signersOf, useMonad, useTreasury, useWaiting, type Waiting } from "@/lib/treasury/hooks";
import { toSafeTx, type Call } from "@/lib/treasury/safe";
import type { Launch, TreasuryState } from "@/lib/treasury/state";
import type { Token } from "@/lib/treasury/tokens";
import { useMounted } from "@/lib/useMounted";

export function TreasuryView({ launch, official }: { launch: Launch; official: boolean }) {
  const { data: state, error } = useTreasury(launch);
  const mounted = useMounted();
  if (!mounted || !state)
    return error ? <div className="mt-10"><Note tone="bad">Couldn&apos;t read the treasury from Monad. Trying again by itself.</Note></div> : <p className="mt-10 text-mute" role="status">Reading the treasury…</p>;
  return <Loaded launch={launch} state={state} official={official && state.ownsNft} />;
}

function Loaded({ launch, state, official }: { launch: Launch; state: TreasuryState; official: boolean }) {
  const { address } = useAccount();
  const { data: waiting } = useWaiting(launch);
  const [ask, setAsk] = useState<Ask | null>(null);
  const isSigner = !!address && state.owners.some((o) => isAddressEqual(o, address));
  const sign: Sign | null = waiting
    ? (title, calls, tokens, onDone) => setAsk({ kind: "sign", title, launch, state, tx: toSafeTx(calls, nextNonce(state, waiting)), tokens, onDone })
    : null;
  return (
    <div className="mt-10 space-y-12">
      {!official && (
        <Note>
          This treasury isn&apos;t the official one until it owns the Simp Cult NFT contract. Don&apos;t send anything to it.
        </Note>
      )}
      {!state.agentOn && <Note tone="bad">The agent is off, so two signatures without the main wallet would be enough. This can&apos;t be turned back on.</Note>}
      <Holds launch={launch} official={official} />
      <Rules launch={launch} state={state} />
      <section aria-labelledby="waiting">
        <h2 id="waiting" className="t-h2 text-[24px]">Waiting for signatures</h2>
        <div className="mt-4"><WaitingList launch={launch} state={state} empty="Nothing is waiting." /></div>
      </section>
      {isSigner && sign && waiting ? (
        <>
          <Passed launch={launch} state={state} waiting={waiting} sign={sign} />
          <Pay launch={launch} sign={sign} />
          <SignerChanges launch={launch} state={state} sign={sign} />
        </>
      ) : (
        <p className="flex flex-wrap items-center gap-3 border-t border-line pt-6 text-[14px] text-mute">
          {address ? "The connected wallet is not a signer of this treasury." : "Are you one of the signers?"}
          <WalletButton variant="quiet" label="Connect a signer" />
        </p>
      )}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  );
}

type Sign = (title: string, calls: Call[], tokens?: Token[], onDone?: () => void) => void;

function Holds({ launch, official }: { launch: Launch; official: boolean }) {
  const { data: worth } = useWorth();
  // only the official treasury has a value; until it is there, and for a trial one, the plain amounts
  const h = official && worth?.treasury && isAddressEqual(worth.treasury, launch.treasury) ? worth : null;
  return (
    <section aria-labelledby="holds">
      <h2 id="holds" className="t-h2 text-[24px]">What it holds</h2>
      {h ? <Worth h={h} /> : <Amounts launch={launch} />}
      <div className="mt-5"><Addr a={launch.treasury} name="Address" /></div>
    </section>
  );
}

function Amounts({ launch }: { launch: Launch }) {
  const { data: money, error } = useBalances(launch.treasury);
  const { data: nfts } = useNfts(launch.treasury);
  return (
    <>
      {error && !money && <div className="mt-4"><Note tone="bad">Couldn&apos;t read the balances. Trying again by itself.</Note></div>}
      <dl className="mt-4 grid gap-px overflow-hidden rounded-[var(--r-lg)] border border-line sm:grid-cols-2">
        <Amount name="MON">{money ? mon(money.mon) : "…"}</Amount>
        <Amount name="Simp Cult NFTs">{nfts ? nfts.ids.length : "…"}</Amount>
        {money?.tokens.map(({ token, amount }) => <Amount key={token.address} name={token.symbol}>{formatUnits(amount, token.decimals)}</Amount>)}
      </dl>
      {nfts && nfts.ids.length > 0 && (
        <details className="mt-4 text-[14px] text-dim">
          <summary className="link tap cursor-pointer">Which NFTs</summary>
          <p className="num mt-2 leading-relaxed">{nfts.ids.map((id) => `#${id}`).join(", ")}</p>
        </details>
      )}
    </>
  );
}

function Amount({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="bg-bg-2 px-5 py-4">
      <dt className="text-[13px] text-mute">{name}</dt>
      <dd className="num mt-1 text-[20px] [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function Rules({ launch, state }: { launch: Launch; state: TreasuryState }) {
  return (
    <section aria-labelledby="rules">
      <h2 id="rules" className="t-h2 text-[24px]">Who signs</h2>
      <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-dim">
        The main wallet has to sign everything, with one of the other keys next to it. No key can move anything alone, and the other keys together can&apos;t
        either. A contract called the agent checks this on every transaction.
      </p>
      <div className="mt-5 space-y-5">
        {state.owners.map((o) => (
          <Addr key={o} a={o} name={roleOf(o, launch, state)}>
            {!state.tested.some((t) => isAddressEqual(t, o)) && <span className="text-[13px] text-warn">Hasn&apos;t signed anything yet</span>}
          </Addr>
        ))}
      </div>
      <ul className="mt-6 space-y-2">
        <Fact ok={state.agentOn}>The agent is on.</Fact>
        <Fact ok={state.threshold === 2}>Two signatures are needed.</Fact>
        <Fact ok={state.ownsNft}>The treasury owns the NFT contract, with the rights to its metadata and images.</Fact>
      </ul>
      <p className="mt-4 text-[14.5px]"><Link href="/treasury/nfts" className="link tap">Update the NFTs, or see what was changed</Link></p>
      <details className="mt-5 text-[14px]">
        <summary className="link tap cursor-pointer">The contracts</summary>
        <div className="mt-4 space-y-5">
          <Addr a={launch.guard} name="Agent" />
          <Addr a={launch.dao} name="DAO" />
          <Addr a={launch.mover} name="NFT mover" />
          <Addr a={launch.launcher} name="Launcher that created them" />
          <Addr a={NFT_ADDRESS} name="Simp Cult NFT" />
        </div>
      </details>
    </section>
  );
}

function Passed({ launch, state, waiting, sign }: { launch: Launch; state: TreasuryState; waiting: Waiting[]; sign: Sign }) {
  const { data: list } = usePassed(launch.dao);
  if (!list?.length) return null;
  // a vote somebody has signed for already: a second transaction for it could never run
  const begun = new Set(waiting.filter((w) => w.tx.nonce >= state.nonce).flatMap((w) => marks(w.tx, launch.dao).ids.map(Number)));
  const carry = (p: Proposal) => sign(`Carry out vote #${p.id}`, carryOut(launch.dao, BigInt(p.id), actionCall(p.action, launch.treasury)));
  return (
    <section aria-labelledby="passed">
      <h2 id="passed" className="t-h2 text-[24px]">Votes to carry out</h2>
      <p className="mt-3 text-[15px] text-dim">These passed. Carrying one out needs the same two signatures as any payment, within 30 days after voting ended.</p>
      <ul className="mt-4 space-y-3">
        {list.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--r-lg)] border border-line p-4">
            <Link className="link min-w-0 [overflow-wrap:anywhere]" href={`/dao/${p.id}`}>#{p.id} {p.title}</Link>
            {begun.has(p.id) ? (
              <span className="text-[13.5px] text-mute">Waiting for signatures above</span>
            ) : (
              <button type="button" className="btn btn-primary btn-sm" disabled={!state.ownsNft} onClick={() => carry(p)}>Check and sign</button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

const PAYMENTS = [KIND.mon, KIND.token, KIND.nft, KIND.artwork] as const;

function Pay({ launch, sign }: { launch: Launch; sign: Sign }) {
  const form = useDraft(launch.treasury);
  const [tried, setTried] = useState(false);
  const r = form.result;
  return (
    <section aria-labelledby="pay">
      <h2 id="pay" className="t-h2 text-[24px]">New payment</h2>
      <p className="mt-3 text-[15px] text-dim">You sign first, then it waits above for the other signature.</p>
      <form
        className="mt-5 max-w-xl"
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!("action" in r)) return;
          sign("Sign a treasury payment", [actionCall(r.action, launch.treasury)!], form.token ? [form.token] : undefined, () => {
            form.reset();
            setTried(false);
          });
        }}
      >
        <ActionFields form={form} kinds={PAYMENTS} />
        {tried && "missing" in r && <p className="mt-3 text-[14px] text-bad" role="alert">{r.missing}</p>}
        <button className="btn btn-primary mt-5">Check and sign</button>
      </form>
    </section>
  );
}

/** adding, replacing and removing signers, one safe step at a time */
function SignerChanges({ launch, state, sign }: { launch: Launch; state: TreasuryState; sign: Sign }) {
  const client = useMonad();
  const [text, setText] = useState("");
  const s = signersOf(launch, state);
  const next = parseAddress(text);
  const taken = !!next && state.owners.some((o) => isAddressEqual(o, next));
  const { data: contract } = useQuery({
    queryKey: ["isContract", next],
    enabled: !!next,
    queryFn: async () => {
      const code = await client.getCode({ address: next! });
      return !!code && code !== "0x" && !code.startsWith("0xef0100");
    },
  });
  const usable = !!next && !taken && contract === false;
  const others = state.owners.filter((o) => !isAddressEqual(o, state.mainWallet));
  const spare = state.owners.length > 2;
  const untested = others.filter((o) => !state.tested.some((t) => isAddressEqual(t, o)));
  const button = (label: string, title: string, make: () => Call[]) => (
    <button type="button" className="btn btn-ghost btn-sm" onClick={() => sign(title, make())}>{label}</button>
  );
  return (
    <section aria-labelledby="signers">
      <h2 id="signers" className="t-h2 text-[24px]">Change who signs</h2>
      <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-dim">
        Both keys that sign a change stay signers after it, so a change can never lock the treasury. That is why some changes take a few steps.
      </p>
      <label className="mt-5 block max-w-xl text-[14px] text-dim">
        New wallet, with its own secret phrase
        <input className="input mono mt-1.5 text-[13px]" value={text} onChange={(e) => setText(e.target.value)} placeholder="0x…" autoComplete="off" spellCheck={false} aria-invalid={!!text && !next} />
      </label>
      {taken && <p className="mt-2 text-[13px] text-bad">That wallet is a signer already.</p>}
      {contract && <p className="mt-2 text-[13px] text-bad">That address is a contract. Signers have to be normal wallets.</p>}
      {usable && (
        <div className="mt-3 flex flex-wrap gap-2">
          {button("Add it as a signer", "Add a signer", () => addSigner(s, next))}
          {spare && others.map((o) => <span key={o}>{button(`Put it in place of ${o.slice(0, 6)}…${o.slice(-4)}`, "Replace a signer", () => replaceSigner(s, o, next))}</span>)}
        </div>
      )}
      <ul className="mt-6 space-y-4">
        {others.map((o) => (
          <li key={o} className="rounded-[var(--r-lg)] border border-line p-4">
            <Addr a={o} name={roleOf(o, launch, state)} />
            <div className="mt-3 flex flex-wrap gap-2">
              {untested.includes(o) && button("Test this key", "Test a key", () => [testCall(launch.treasury)])}
              {button("Make it the main wallet", "Change the main wallet", () => changeMainWallet(s, o))}
              {spare && button("Take it off", "Remove a signer", () => removeSigner(s, o))}
            </div>
          </li>
        ))}
      </ul>
      <details className="mt-5 max-w-[62ch] text-[14px] text-dim">
        <summary className="link tap cursor-pointer">How to do the usual changes</summary>
        <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed">
          <li><b className="text-text">A second or backup key is lost:</b> put a new wallet in its place. The main wallet and the key you still have sign it.</li>
          <li><b className="text-text">There are only two signers:</b> add the new wallet first, then take the old one off with the new wallet signing.</li>
          <li><b className="text-text">A new main wallet:</b> add it, then make it the main wallet (it signs that itself), then take the old one off.</li>
          <li><b className="text-text">The main wallet is lost:</b> nobody can help. Everything here stays locked, so keep its secret phrase safe.</li>
        </ul>
      </details>
    </section>
  );
}
