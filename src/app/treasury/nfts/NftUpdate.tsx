"use client";

import { useState, type ReactNode } from "react";
import { isAddressEqual, type Address } from "viem";
import { useAccount, useDisconnect } from "wagmi";
import { Fact, Note, roleOf } from "@/components/treasury/Bits";
import { Confirm, type Ask } from "@/components/treasury/Confirm";
import { WaitingList } from "@/components/treasury/Waiting";
import { WalletButton } from "@/components/wallet/WalletButton";
import { WalletList } from "@/components/wallet/WalletModal";
import { explorerAddress, explorerTx, NFT_ADDRESS, short } from "@/lib/config";
import { useBase, useDetails, useFileCheck, useNoteNfts, useOldOnes, useUnused, useUpdates } from "@/lib/nft/hooks";
import { FIRST_BASE, FOUNDERS, FOUNDER_STYLE, NFT_BASE, traitOf } from "@/lib/nft/media";
import { KEEP, MOST_MOVES, planned, readMoves, updateCalls, type Move } from "@/lib/nft/update";
import { parseAddress, setArtwork } from "@/lib/treasury/actions";
import { useNfts } from "@/lib/treasury/holdings";
import { nextNonce, partners, useTreasury, useWaiting, type Waiting } from "@/lib/treasury/hooks";
import { packSignatures, toSafeTx, type Call } from "@/lib/treasury/safe";
import type { Launch, TreasuryState } from "@/lib/treasury/state";
import { useMounted } from "@/lib/useMounted";
import { BeforeAfter, CollectionPicture, Everything } from "./Pictures";

export function NftUpdate({ launch }: { launch: Launch }) {
  const mounted = useMounted();
  const { data: state, error } = useTreasury(launch);
  const base = useBase();
  const failed = error ?? base.error;
  if (!mounted || !state || base.data === undefined)
    return failed ? <div className="mt-10"><Note tone="bad">Couldn&apos;t read the NFT contract from Monad. Trying again by itself.</Note></div> : <p className="mt-10 text-mute" role="status">Reading the NFT contract…</p>;
  return <Loaded launch={launch} state={state} base={base.data} />;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="t-h2 text-[24px]">{title}</h2>
      {children}
    </section>
  );
}

function Loaded({ launch, state, base }: { launch: Launch; state: TreasuryState; base: string }) {
  const { address } = useAccount();
  const { data: waiting } = useWaiting(launch);
  const { data: ours } = useNfts(waiting?.length ? launch.treasury : undefined);
  const isSigner = !!address && state.owners.some((o) => isAddressEqual(o, address));
  const plan = planned(base, (waiting ?? []).filter((w) => w.tx.nonce >= state.nonce), launch.treasury, ours?.ids);
  const { next, copies } = plan;
  const both = !!next && !!packSignatures(state, next.signed, partners(next.tx, launch, state));
  return (
    <div className="mt-10 space-y-12">
      <ul className="space-y-2">
        <Fact ok={state.ownsNft}>The treasury owns the NFT contract, so only its signers can change the collection.</Fact>
        {base === NFT_BASE ? (
          <AllNew isSigner={isSigner} />
        ) : (
          <Fact ok={false}>
            {!next
              ? "The NFTs still show their first artwork."
              : !both
                ? "An update is waiting for its second signature."
                : next.tx.nonce === state.nonce
                  ? "Both signatures are there. “Send” below finishes the update."
                  : "An update has both signatures and waits for its turn below."}
          </Fact>
        )}
      </ul>
      <Section id="waiting" title="Waiting for signatures">
        {next && <WhoIsNext w={next} both={both} launch={launch} state={state} isSigner={isSigner} />}
        {copies.length > 0 && (
          <div className="mt-4">
            <Note>
              {new Intl.ListFormat("en").format(copies.map((w) => `#${w.tx.nonce}`))} {copies.length === 1 ? "is a copy and isn’t" : "are copies and aren’t"} needed.
              {isSigner && ` Take ${copies.length === 1 ? "it" : "them"} off the list: every new treasury transaction has to wait behind ${copies.length === 1 ? "it" : "them"}.`}
            </Note>
          </div>
        )}
        <div className="mt-4"><WaitingList launch={launch} state={state} empty="Nothing is waiting." /></div>
      </Section>
      {isSigner && waiting ? (
        <Prepare launch={launch} state={state} waiting={waiting} base={base} plan={plan} />
      ) : (
        <p className="flex flex-wrap items-center gap-3 border-y border-line py-6 text-[14px] text-mute">
          {address ? "The connected wallet is not a signer of the treasury." : "Are you one of the treasury’s signers?"}
          <WalletButton variant="quiet" label="Connect a signer" />
        </p>
      )}
      <Record />
    </div>
  );
}

/** whose turn it is: a signer who is done can't see from the list alone that another wallet has to be connected now */
function WhoIsNext({ w, both, launch, state, isSigner }: { w: Waiting; both: boolean; launch: Launch; state: TreasuryState; isSigner: boolean }) {
  const { address } = useAccount();
  const { disconnect } = useDisconnect();
  const [pick, setPick] = useState(false);
  if (pick && !address) return <div className="mt-4 max-w-xl"><WalletList showSend={false} /></div>;
  if (!address || !isSigner || (both && w.tx.nonce !== state.nonce)) return null;

  const has = (a: Address) => w.signed.some((s) => isAddressEqual(s.signer, a));
  const missing = has(state.mainWallet) ? partners(w.tx, launch, state) : [state.mainWallet];
  const id = `#${w.tx.nonce}`;
  const mine = missing.some((a) => isAddressEqual(a, address));
  return (
    <div className="mt-4 max-w-[62ch] text-[15px] leading-relaxed" role="status">
      <p>
        <b>Next:</b>{" "}
        {both
          ? `press “Send” on ${id}. Both signatures are there, and nothing changes until it is sent.`
          : mine
            ? `press “Sign” on ${id} with this wallet. Signing is free.`
            : `${missing.map((a) => `the ${roleOf(a, launch, state).toLowerCase()} (${short(a)})`).join(" or ")} has to sign ${id}. ${has(address) ? "This wallet has signed already. " : ""}Switch to that one in your wallet app or connect it here, then press “Sign” on ${id}.`}
      </p>
      {!both && !mine && (
        <button
          type="button"
          className="btn btn-primary btn-sm mt-3"
          onClick={() => {
            setPick(true);
            disconnect();
          }}
        >
          Connect the other wallet
        </button>
      )}
    </div>
  );
}

/** the new artwork is on: "all 421" is only said once each of them has been read */
function AllNew({ isSigner }: { isSigner: boolean }) {
  const { data: old, error } = useOldOnes();
  if (!old) return <Fact ok={undefined}>The new artwork is on. {error ? "Monad didn’t answer for all 421. Trying again…" : "Reading all 421 NFTs to make sure…"}</Fact>;
  if (old.length)
    return (
      <Fact ok={false}>
        The new artwork is on, but {old.length} of the 421 {old.length === 1 ? "doesn’t" : "don’t"} show it yet: {old.slice(0, 6).map((id) => `#${id}`).join(", ")}
        {old.length > 6 && " and more"}. Reading them again…
      </Fact>
    );
  return (
    <Fact ok>
      All 421 NFTs show the new artwork: each one was just read from Monad.
      {isSigner && <> Left to do by hand: <a href="#collection" className="link">the pictures on the marketplaces</a>.</>}
    </Fact>
  );
}

function Prepare({ launch, state, waiting, base, plan }: { launch: Launch; state: TreasuryState; waiting: Waiting[]; base: string; plan: ReturnType<typeof planned<Waiting>> }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [gifts, setGifts] = useState<Record<number, string>>({});
  const [text, setText] = useState("");
  const { data: all, error } = useDetails(true);
  const { data: updates } = useUpdates();
  const { data: ours } = useNfts(launch.treasury);
  const { data: main, error: mainError } = useNfts(state.mainWallet);
  const { check, run } = useFileCheck();
  const isOn = base === NFT_BASE;
  const artwork = !isOn && plan.base !== NFT_BASE;

  const held = ours?.ids ?? [];
  const free = held.filter((id) => !plan.ids.includes(id));
  const founders = FOUNDERS.filter((id) => free.includes(id));
  const given: Move[] = founders.flatMap((id) => {
    const to = parseAddress(gifts[id] ?? "");
    return to && !isAddressEqual(to, launch.treasury) ? [{ id, to }] : [];
  });
  const badGift = founders.some((id) => gifts[id]?.trim() && !given.some((g) => g.id === id));
  const { data: unused = [] } = useUnused(given.map((g) => g.to));
  const others = readMoves(text, held, launch.treasury, given.map((g) => g.id), plan.ids);
  const moves = [...given, ...others.moves];
  const left = free.length - moves.length;

  const checked = check && !check.running && !check.problems.length;
  const stop = !ours
    ? "Reading the treasury’s NFTs…"
    : !artwork && !moves.length
      ? isOn
        ? "Fill in who gets an NFT first."
        : "The new artwork waits already, so there is nothing to sign here."
      : badGift || others.problems.length
        ? "Fix the wallet addresses above first."
        : moves.length > MOST_MOVES
          ? `One transaction can hand out ${MOST_MOVES} NFTs, and this is ${moves.length}. Do the rest in a second one.`
          : artwork && !checked
            ? "Check the files first."
            : artwork && !updates?.open
              ? "The new details can’t be read at simpcult.com yet. They have to be live there before anybody signs."
              : null;

  const sign = (title: string, calls: Call[], onDone?: () => void) =>
    setAsk({ kind: "sign", title, launch, state, tx: toSafeTx(calls, nextNonce(state, waiting)), onDone });
  const five = main?.ids ?? [];
  const odd = all ? five.filter((id) => traitOf(all[id - 1], "Edition") !== FOUNDER_STYLE) : [];

  return (
    <>
      <Section id="pictures" title="1. Look at the pictures">
        <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-dim">Press a new picture to see it move, with its traits.</p>
        {error && !all && <div className="mt-4"><Note tone="bad">Couldn&apos;t load the new pictures. Reload the page.</Note></div>}
        {all && (
          <>
            <h3 className="t-h3 mt-6 text-[17px]">The main wallet&apos;s NFTs, in the founder style</h3>
            <ul className="mt-3 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">{five.map((id) => <BeforeAfter key={id} id={id} d={all[id - 1]} before={!isOn} />)}</ul>
            {!five.length && <p className="mt-2 text-[15px] text-mute">{main ? "The main wallet holds no Simp Cult NFT." : mainError ? "The chain didn’t answer. Trying again." : "Looking up what the main wallet holds…"}</p>}
            {odd.length > 0 && <div className="mt-3"><Note>These don&apos;t have the founder style: {odd.map((id) => `#${id}`).join(", ")}. The main wallet&apos;s NFTs changed since the pictures were made.</Note></div>}
            <h3 className="t-h3 mt-8 text-[17px]">The three founder gifts</h3>
            <p className="mt-2 max-w-[62ch] text-[15px] leading-relaxed text-dim">
              Each one is the only one of its kind, and all three founders have said yes to their portrait.
            </p>
            <ul className="mt-3 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3">{FOUNDERS.map((id) => <BeforeAfter key={id} id={id} d={all[id - 1]} before={!isOn} />)}</ul>
            <Everything all={all} />
          </>
        )}
      </Section>

      <Section id="files" title="2. Check the files">
        <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-dim">Reads the details of all 421 and looks up every picture and video.</p>
        <button type="button" className="btn btn-ghost mt-4" disabled={check?.running} onClick={() => void run()}>{check && !check.running ? "Check again" : "Check all 421"}</button>
        {check && (
          <div className="mt-4 max-w-xl" role="status">
            {check.running ? (
              <>
                <div className="h-2 overflow-hidden rounded-full bg-bg-2"><div className="h-full bg-[var(--gold)]" style={{ width: `${(check.done / check.of) * 100}%` }} /></div>
                <p className="num mt-2 text-[14px] text-dim">{check.done} of {check.of}</p>
              </>
            ) : check.problems.length ? (
              <Note tone="bad">{check.problems.length} with a problem. {check.problems.slice(0, 5).join(". ")}{check.problems.length > 5 && "…"}</Note>
            ) : (
              <Note tone="ok">All 421 have their details, picture and video.</Note>
            )}
          </div>
        )}
      </Section>

      <Section id="owners" title="3. Say who gets what">
        <p className="mt-3 max-w-[62ch] text-[15px] leading-relaxed text-dim">
          The treasury holds {ours ? held.length : "…"} of the 421. Leave a field empty to keep that NFT for now and send it another time. A sent NFT can&apos;t be
          taken back, so get each address from its owner.
        </p>
        <div className="mt-5 max-w-xl space-y-4">
          {FOUNDERS.map((id) => (
            <label key={id} className="block text-[14px] text-dim">
              Founder gift, No. {id}
              {ours && !free.includes(id) ? (
                <span className="mt-1.5 block text-[14px] text-ok">{held.includes(id) ? "In a waiting transaction already" : "Not in the treasury any more"}</span>
              ) : (
                <input
                  className="input mono mt-1.5 text-[13px]"
                  value={gifts[id] ?? ""}
                  onChange={(e) => setGifts((g) => ({ ...g, [id]: e.target.value }))}
                  placeholder="0x…"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={!!gifts[id]?.trim() && !given.some((g) => g.id === id)}
                />
              )}
              {given.some((g) => g.id === id && unused.includes(g.to)) && (
                <span className="mt-1.5 block text-[14px] text-warn" role="status">This wallet has never sent anything on Monad. Make sure the address is right.</span>
              )}
            </label>
          ))}
          <label className="block text-[14px] text-dim">
            Other NFTs from the treasury, one on each line: its number, a space, the wallet
            <textarea className="input mono mt-1.5 min-h-28 text-[13px]" value={text} onChange={(e) => setText(e.target.value)} placeholder="12 0x…" autoComplete="off" spellCheck={false} aria-invalid={others.problems.length > 0} />
          </label>
          {others.problems.length > 0 && (
            <ul className="space-y-1 text-[14px] text-bad" role="alert">{others.problems.slice(0, 6).map((p) => <li key={p}>{p}</li>)}</ul>
          )}
          {ours && moves.length > 0 && left < KEEP && <Note>The treasury would keep {left} NFTs. {KEEP} are meant to stay for collaborations.</Note>}
        </div>
      </Section>

      <Section id="sign" title="4. Sign it">
        <ul className="mt-4 space-y-2 text-[15px] text-dim">
          <li>{artwork ? "All 421 NFTs get their new name, traits, picture and video." : isOn ? "The artwork stays as it is: it is updated already." : "The new artwork is not part of this: it waits already."}</li>
          <li>{moves.length ? `${moves.length} ${moves.length === 1 ? "NFT goes to its new owner" : "NFTs go to their new owners"}: ${moves.map((m) => `#${m.id}`).join(", ")}.` : "No NFT changes hands."}</li>
        </ul>
        {plan.next && (
          <div className="mt-4">
            <Note>
              #{String(plan.next.tx.nonce)} waits at the <a href="#waiting" className="link">top of this page</a> already. Finish that one first: it says there what comes next.
            </Note>
          </div>
        )}
        <button
          type="button"
          className="btn btn-primary mt-5"
          disabled={!!stop}
          onClick={() =>
            sign(artwork ? "Sign the NFT update" : "Sign the NFT gifts", updateCalls(launch.treasury, artwork, moves), () => {
              setGifts({});
              setText("");
            })
          }
        >
          Check and sign
        </button>
        {stop && <p className="mt-3 text-[14px] text-mute" role="status">{stop}</p>}
        <p className="mt-4 max-w-[62ch] text-[14px] leading-relaxed text-mute">
          After your signature it waits at the top of this page. The other key signs it there, and then anybody can send it. Marketplaces may show the old pictures for
          a few hours. “Refresh Metadata” on an NFT there is faster.
        </p>
        {isOn && plan.base === NFT_BASE && (
          <details className="mt-5 text-[14px] text-dim">
            <summary className="link tap cursor-pointer">Something is wrong with the new artwork</summary>
            <p className="mt-2 max-w-[62ch] leading-relaxed">This puts the first artwork back for all 421. It needs both signatures too, and can be undone the same way.</p>
            <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={() => sign("Put the first artwork back", [setArtwork(NFT_ADDRESS, FIRST_BASE)])}>Put the first artwork back</button>
          </details>
        )}
      </Section>

      <Section id="collection" title="5. Change the collection picture"><CollectionPicture /></Section>
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </>
  );
}

const day = (at: number) => new Date(at).toLocaleString("en-US", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" });
const artworkName = (base: string) => (base === NFT_BASE ? "The new artwork, for all 421" : base === FIRST_BASE ? "The first artwork put back, for all 421" : `Artwork from ${base}`);

function Record() {
  const { data, error } = useUpdates();
  const note = useNoteNfts();
  const [hash, setHash] = useState("");
  const [said, setSaid] = useState<string | null>(null);
  return (
    <Section id="record" title="What was changed">
      {error && !data ? (
        <div className="mt-4"><Note tone="bad">Couldn&apos;t load the record. Trying again by itself.</Note></div>
      ) : !data ? (
        <p className="mt-4 text-[14px] text-mute">Loading…</p>
      ) : !data.updates.length ? (
        <p className="mt-4 text-[14px] text-mute">Nothing yet. Every change the treasury makes to the collection is written down here.</p>
      ) : (
        <ol className="mt-4 space-y-3">
          {data.updates.map((u) => (
            <li key={u.hash} className="rounded-[var(--r-lg)] border border-line p-4 text-[14.5px]">
              <p className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="num text-mute">{day(u.at)}</span>
                <a href={explorerTx(u.hash)} target="_blank" rel="noreferrer" className="link tap text-[14px]">See the transaction</a>
              </p>
              {u.base !== undefined && <p className="mt-2 [overflow-wrap:anywhere]">{artworkName(u.base)}</p>}
              {u.moves.length > 0 && (
                <ul className="mt-2 space-y-1 text-dim">
                  {u.moves.map((m) => (
                    <li key={m.id} className="num">
                      #{m.id} to <a href={explorerAddress(m.to)} target="_blank" rel="noreferrer" className="link mono text-[13px] [overflow-wrap:anywhere]">{m.to}</a>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
      <details className="mt-5 text-[14px] text-dim">
        <summary className="link tap cursor-pointer">Is a change missing?</summary>
        <form
          className="mt-3 flex max-w-xl flex-wrap items-end gap-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await note(hash.trim().toLowerCase());
            setSaid(r instanceof Error ? r.message : "It’s on the record.");
          }}
        >
          <label className="min-w-0 flex-1 basis-64">
            Transaction hash
            <input className="input mono mt-1.5 text-[13px]" value={hash} onChange={(e) => setHash(e.target.value)} placeholder="0x…" autoComplete="off" spellCheck={false} />
          </label>
          <button className="btn btn-ghost">Add it</button>
          {said && <p className="basis-full" role="status">{said}</p>}
        </form>
      </details>
    </Section>
  );
}
