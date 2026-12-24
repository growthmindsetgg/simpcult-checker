"use client";

import { useState } from "react";
import { encodeFunctionData, formatUnits, isAddressEqual, type Address } from "viem";
import Link from "next/link";
import { useAccount } from "wagmi";
import { Addr, Copy, Fact, Note, roleOf } from "@/components/treasury/Bits";
import { Confirm, type Ask } from "@/components/treasury/Confirm";
import { WaitingList } from "@/components/treasury/Waiting";
import { NFT_ADDRESS } from "@/lib/config";
import { moverAbi, nftAbi } from "@/lib/treasury/abi";
import { isTest, testCall } from "@/lib/treasury/actions";
import { mon, RESERVE } from "@/lib/treasury/check";
import { useBalances, useNfts, type FewMover, type Held } from "@/lib/treasury/holdings";
import { nextNonce, useWaiting } from "@/lib/treasury/hooks";
import { toSafeTx } from "@/lib/treasury/safe";
import type { Launch, TreasuryState } from "@/lib/treasury/state";
import { NeedWallet } from "./Before";
import { Other } from "./Other";
import { Part } from "./Part";
import { FEW } from "./step";
import { Trial } from "./Trial";

type Asking = { ask: (a: Ask) => void };

export function Tests({ launch, state }: { launch: Launch; state: TreasuryState }) {
  const { data: waiting } = useWaiting(launch);
  const [ask, setAsk] = useState<Ask | null>(null);
  const tested = (a: Address) => state.tested.some((t) => isAddressEqual(t, a));
  const others = state.owners.filter((o) => !isAddressEqual(o, state.mainWallet));
  const missing = others.filter((o) => !tested(o)).length;
  const signedByMain = (waiting ?? []).filter(
    (w) => w.tx.nonce >= state.nonce && isTest(w.tx, launch.treasury) && w.signed.some((s) => isAddressEqual(s.signer, state.mainWallet)),
  ).length;
  const more = missing - signedByMain;
  const link = `${location.origin}/treasury?launcher=${launch.launcher}`;
  return (
    <>
      <p className="text-[14.5px] text-dim">
        Before anything valuable goes in, every key signs a test that moves nothing. The NFT mover refuses to work until all of them have. Signing is free,
        so the second and the backup key need no MON. Only Send costs a small fee, and the main wallet pays that.
      </p>
      <ul className="space-y-2">
        {state.owners.map((o) => (
          <Fact key={o} ok={tested(o)}>
            {roleOf(o, launch, state)} <span className="mono break-all text-[12.5px]">{o}</span>
          </Fact>
        ))}
      </ul>
      <ol className="list-decimal space-y-1.5 pl-5 text-[14.5px] text-dim">
        <li>The main wallet signs {others.length === 1 ? "one test" : `${others.length} tests, one for each other key`}.</li>
        <li>Each other key signs one of them, on its own device or here after you switch wallets.</li>
        <li>Any wallet with a little MON sends them.</li>
      </ol>
      <div className="rounded-[var(--r-lg)] border border-line bg-bg-2 p-4">
        <p className="text-[13.5px] text-mute">Link for the other keys&apos; devices:</p>
        <p className="mono mt-1 break-all text-[13px]">{link}</p>
        <p className="mt-3"><Copy text={link} label="Copy the link" /></p>
      </div>
      <NeedWallet who={state.owners} name="wallet that signs next" />
      {waiting && more > 0 && (
        <button
          type="button"
          className="btn btn-primary"
          onClick={() =>
            setAsk({ kind: "sign", title: "Sign a test with the main wallet", launch, state, tx: toSafeTx([testCall(launch.treasury)], nextNonce(state, waiting)) })
          }
        >
          {signedByMain ? "Sign the next test" : "Sign the first test"}
        </button>
      )}
      <WaitingList launch={launch} state={state} />
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </>
  );
}

export function Ownership({ launch, state, main, ask }: { launch: Launch; state: TreasuryState; main: Address } & Asking) {
  const [sure, setSure] = useState(false);
  const ready = state.tested.length === state.owners.length && state.agentOn && state.threshold === 2;
  return (
    <>
      <ul className="space-y-2">
        <Fact ok={state.tested.length === state.owners.length}>Every key has signed for the treasury.</Fact>
        <Fact ok={state.threshold === 2}>The treasury needs two signatures.</Fact>
        <Fact ok={state.agentOn}>The agent is on.</Fact>
      </ul>
      <p className="text-[14.5px] text-dim">
        The NFT contract has one owner, and the right to change the metadata and the images belongs to that owner. So this one transaction moves all of it.
        The treasury can hand it back later, with two signatures. One wallet alone can&apos;t.
      </p>
      <Note>
        Do this first: on OpenSea, open the collection in Studio and add the main wallet as a collaborator. Then you can still edit the banner and the text
        there. Only the owner can change creator earnings on OpenSea.
      </Note>
      <p className="text-[14px] text-mute">Royalties keep going to the main wallet until the treasury changes that.</p>
      <label className="flex cursor-pointer items-start gap-2.5 text-[14px] text-dim">
        <input type="checkbox" className="mt-1" checked={sure} onChange={(e) => setSure(e.target.checked)} />
        The secret phrases of all {state.owners.length} wallets are written down and kept in different places.
      </label>
      <NeedWallet who={main} />
      <button
        type="button"
        className="btn btn-primary"
        disabled={!ready || !sure}
        onClick={() =>
          ask({
            kind: "send",
            title: "Move the NFT contract",
            lines: [
              { tone: "plain", text: `Makes the treasury ${launch.treasury} the owner of the Simp Cult NFT contract.` },
              { tone: "plain", text: "The rights to change metadata, images, royalties and supply go with it." },
              { tone: "warn", text: "This wallet alone can't undo it." },
            ],
            toName: "The Simp Cult NFT contract",
            tx: { to: NFT_ADDRESS, data: encodeFunctionData({ abi: nftAbi, functionName: "transferOwnership", args: [launch.treasury] }) },
            from: main,
            done: "The treasury owns the NFT contract",
          })
        }
      >
        Check and move it
      </button>
    </>
  );
}

export function Funds({ launch, state, main, held, ask, done }: { launch: Launch; state: TreasuryState; main: Address; held?: Held; done: () => void } & Asking) {
  const { address } = useAccount();
  // the small trial is for the wallets that sign; anyone else is here to move their own wallet's money
  const signs = !!address && state.owners.some((o) => isAddressEqual(o, address));
  return (
    <>
      <p className="text-[14.5px] text-dim">
        The MON and the tokens in the main wallet are yours and stay there. Only its Simp Cult NFTs go to the treasury, in the next step.
      </p>
      {signs && <Trial launch={launch} state={state} main={main} held={held} ask={ask} />}
      <div className="space-y-3 rounded-[var(--r-lg)] border border-line p-4">
        <h3 className="text-[15.5px] font-semibold">Move everything from another wallet</h3>
        <p className="text-[14.5px] text-dim">
          Connect the wallet whose money belongs to the treasury. You see all it holds on Monad, and it goes to the treasury: MON, tokens and Simp Cult NFTs.
        </p>
        <Other launch={launch} state={state} main={main} />
      </div>
      <button type="button" className="btn btn-ghost" onClick={done}>Done here, go on to the NFTs</button>
    </>
  );
}

export function Nfts({
  launch,
  main,
  held,
  few,
  keep,
  choose,
  ask,
}: { launch: Launch; main: Address; held: Held; few: FewMover; keep: number; choose: (few: boolean) => void } & Asking) {
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set(held.ids.slice(0, keep)));
  const [pictures, setPictures] = useState(false);
  const usual = Number(launch.settings.keep);
  const small = keep !== usual;
  const mover = small ? few.address : launch.mover;
  const allowed = small ? few.approved : held.approved;
  const stay = held.ids.filter((id) => picked.has(id));
  const go = held.ids.filter((id) => !picked.has(id));
  const moved = held.ids.length <= keep;
  const right = stay.length === keep;
  const approval = (who: Address, on: boolean) =>
    ask({
      kind: "send",
      title: on ? "Allow the mover" : "Take the permission back",
      lines: on
        ? [
            { tone: "plain", text: `Lets the mover contract ${who} take Simp Cult NFTs out of the main wallet.` },
            { tone: "plain", text: `It can only send them to the treasury, only when the main wallet asks, and never leaves fewer than ${keep}.` },
            { tone: "plain", text: "You take this permission back in the last part." },
          ]
        : [{ tone: "plain", text: `The mover contract ${who} can't touch any NFT of the main wallet after this.` }],
      toName: "The Simp Cult NFT contract",
      tx: { to: NFT_ADDRESS, data: encodeFunctionData({ abi: nftAbi, functionName: "setApprovalForAll", args: [who, on] }) },
      from: main,
      done: on ? "The mover may move them" : "Permission taken back",
    });
  const back = [...(held.approved ? [launch.mover] : []), ...(few.approved ? [few.address] : [])];
  const first = small ? 2 : 1;

  return (
    <>
      <NeedWallet who={main} />
      {held.ids.length > FEW && (
        <fieldset className="rounded-[var(--r-lg)] border border-line p-4" disabled={few.approved}>
          <legend className="t-caps px-1">How many stay in the main wallet</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            {[usual, FEW].map((n) => (
              <label key={n} className="tap inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-[14.5px]">
                <input type="radio" name="stay" checked={keep === n} onChange={() => choose(n === FEW)} />
                <span>
                  <span className="num">{n}</span> stay, <span className="num">{Math.max(0, held.ids.length - n)}</span> {held.ids.length > n ? "go" : "more go"} to the treasury
                </span>
              </label>
            ))}
          </div>
          {small && (
            <p className="mt-1.5 text-[13.5px] text-mute">
              The treasury&apos;s own mover never leaves fewer than {usual}. So this takes one more transaction first, which creates a second mover: the same
              contract, with {FEW} instead of {usual}.
            </p>
          )}
        </fieldset>
      )}
      {moved ? (
        <>
          <p className="text-[14.5px] text-dim">
            {held.ids.length} NFTs are in the main wallet, so nothing more has to move. {back.length > 0 && "One thing is left: take the mover's permission back."}
          </p>
          {back.map((m) => (
            <button key={m} type="button" className="btn btn-primary" onClick={() => approval(m, false)}>Check and take it back</button>
          ))}
        </>
      ) : (
        <>
          <p className="text-[14.5px] text-dim">
            The main wallet holds {held.ids.length}. Mark the {keep} that stay, for KOLs later. The other {held.ids.length - keep} go to the treasury.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set(held.ids.slice(0, keep)))}>First {keep}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set(held.ids.slice(-keep)))}>Last {keep}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicked(new Set())}>None</button>
            <label className="tap ml-auto inline-flex cursor-pointer items-center gap-2 text-[13.5px] text-dim">
              <input type="checkbox" checked={pictures} onChange={(e) => setPictures(e.target.checked)} /> Show pictures
            </label>
          </div>
          <div className="grid max-h-96 grid-cols-4 gap-2 overflow-y-auto rounded-[var(--r-lg)] border border-line p-2 sm:grid-cols-6" role="group" aria-label={`NFTs that stay in the main wallet, ${keep} needed`}>
            {held.ids.map((id) => {
              const on = picked.has(id);
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  data-on={on}
                  onClick={() => {
                    const next = new Set(picked);
                    if (!next.delete(id)) next.add(id);
                    setPicked(next);
                  }}
                  className="glass glass-hover min-h-11 overflow-hidden rounded-lg text-center text-[13px] data-[on=true]:border-[var(--gold-hi)] data-[on=true]:shadow-[inset_0_0_0_1px_var(--gold-hi),var(--shadow-1)]"
                >
                  {pictures && <Picture id={id} />}
                  <span className="num block py-1.5">#{id}</span>
                  <span className={`block pb-1.5 text-[11px] ${on ? "text-gold" : "text-mute"}`}>{on ? "stays" : "moves"}</span>
                </button>
              );
            })}
          </div>
          <p className={`text-[14.5px] ${right ? "text-ok" : "text-warn"}`} aria-live="polite">
            {stay.length} of {keep} marked to stay. {!right && (stay.length > keep ? `Unmark ${stay.length - keep}.` : `Mark ${keep - stay.length} more.`)}
          </p>
          <ol className="space-y-3 text-[14.5px] text-dim">
            {small && (
              <Part n={1} done={few.made} text={`Create the second mover, the one that leaves ${FEW}.`}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() =>
                    ask({
                      kind: "send",
                      title: "Create the second mover",
                      lines: [
                        { tone: "plain", text: `Puts a small contract on Monad, at ${few.address}. No NFT and no MON moves, apart from the fee.` },
                        { tone: "plain", text: `It is the treasury's own mover again, but it lets all NFTs except ${FEW} go to the treasury.` },
                      ],
                      toName: "The public contract that creates others",
                      tx: few.create,
                      from: main,
                      done: "The second mover is there",
                    })
                  }
                >
                  Check and create it
                </button>
              </Part>
            )}
            <Part n={first} done={allowed} text="Allow the mover contract to move them." off={small && !few.made}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => approval(mover, true)}>Check and allow</button>
            </Part>
            <Part n={first + 1} text={`Move ${go.length} NFTs in one transaction.`} off={!allowed}>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!right}
                onClick={() =>
                  ask({
                    kind: "send",
                    title: `Move ${go.length} NFTs`,
                    lines: [
                      { tone: "plain", text: `Sends ${go.length} Simp Cult NFTs from the main wallet to the treasury ${launch.treasury}.` },
                      { tone: "plain", text: `Exactly ${keep} stay. If the count is off by even one, nothing moves.` },
                      { tone: "plain", text: `Going: ${go.map((x) => `#${x}`).join(", ")}` },
                    ],
                    toName: "The NFT mover",
                    tx: { to: mover, data: encodeFunctionData({ abi: moverAbi, functionName: "moveToTreasury", args: [go.map(BigInt), BigInt(keep)] }) },
                    from: main,
                    done: `${go.length} NFTs are in the treasury`,
                  })
                }
              >
                Check and move
              </button>
            </Part>
            <Part n={first + 2} text="Take the permission back." off />
          </ol>
        </>
      )}
    </>
  );
}

/** a picture can take ten seconds to come off IPFS, so the space says so until it is there */
function Picture({ id }: { id: number }) {
  const [is, setIs] = useState<"loading" | "here" | "none">("loading");
  return (
    <span className="relative grid aspect-square place-items-center bg-bg-2 text-[11px] text-mute">
      {is === "loading" ? "loading…" : is === "none" ? "no picture" : null}
      {is !== "none" && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/face?id=${id}`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" onLoad={() => setIs("here")} onError={() => setIs("none")} />
      )}
    </span>
  );
}

export function Finish({
  launch,
  state,
  main,
  held,
  few,
  keep,
  rights,
  back,
  more,
}: {
  launch: Launch;
  state: TreasuryState;
  main: Address;
  held?: Held;
  few?: FewMover;
  keep: number;
  rights?: { treasury: boolean; main: boolean };
  back: () => void;
  more: () => void;
}) {
  const { data: there } = useNfts(launch.treasury);
  const { data: money } = useBalances(launch.treasury);
  const { data: left } = useBalances(main);
  const spare = (held?.ids.length ?? 0) - FEW;
  return (
    <>
      <p className="text-[14.5px] text-dim">All read from the chain just now.</p>
      <ul className="space-y-2">
        <Fact ok={state.ownsNft}>The treasury owns the NFT contract.</Fact>
        <Fact ok={rights && rights.treasury && !rights.main}>Only the treasury can change the metadata and images. The main wallet alone can&apos;t any more.</Fact>
        <Fact ok={state.agentOn && state.threshold === 2}>Every payment needs the main wallet and one other key. The agent is on.</Fact>
        <Fact ok={state.tested.length === state.owners.length}>All {state.owners.length} signers have signed for the treasury.</Fact>
        <Fact ok={there && there.ids.length > 0}>The treasury holds {there?.ids.length ?? "…"} Simp Cult NFTs.</Fact>
        <Fact ok={held && held.ids.length === keep}>
          {held?.ids.length ?? "…"} NFTs are in the main wallet{held && held.ids.length !== keep ? ` (the plan was ${keep})` : ", kept for KOLs"}.
        </Fact>
        <Fact ok={held && few && !held.approved && !few.approved}>No mover has permission any more.</Fact>
        <Fact ok={money && true}>
          The treasury holds {money ? [`${mon(money.mon)} MON`, ...money.tokens.map((t) => `${formatUnits(t.amount, t.token.decimals)} ${t.token.symbol}`)].join(", ") : "…"}.
        </Fact>
        <Fact ok={left && left.mon >= RESERVE}>The main wallet still has {left ? mon(left.mon) : "…"} MON of its own.</Fact>
      </ul>
      <Addr a={launch.treasury} name="The treasury" />
      <Addr a={launch.guard} name="The agent" />
      <Addr a={launch.dao} name="The DAO" />
      <div className="flex flex-wrap gap-3">
        <Link className="btn btn-primary" href="/treasury">Open the treasury</Link>
        <Link className="btn btn-ghost" href="/dao">Open the DAO</Link>
        <button type="button" className="btn btn-ghost" onClick={back}>Move from another wallet</button>
        {keep !== FEW && spare > 0 && (
          <button type="button" className="btn btn-ghost" onClick={more}>Send {spare} more NFTs, keep {FEW}</button>
        )}
      </div>
      <p className="text-[14px] text-mute">Later: the NFTs in the main wallet go to KOLs, and new images for all NFTs come with v0.8.5.</p>
    </>
  );
}
