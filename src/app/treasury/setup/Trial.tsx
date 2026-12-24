"use client";

import { useState } from "react";
import { isAddressEqual, parseEther, type Address } from "viem";
import { Copy, Note } from "@/components/treasury/Bits";
import { Confirm, type Ask } from "@/components/treasury/Confirm";
import { WaitingList } from "@/components/treasury/Waiting";
import { NFT_ADDRESS } from "@/lib/config";
import { sendMon, sendNft } from "@/lib/treasury/actions";
import { mon } from "@/lib/treasury/check";
import { useBalances, useNfts, type Held } from "@/lib/treasury/holdings";
import { nextNonce, useWaiting } from "@/lib/treasury/hooks";
import { toSafeTx } from "@/lib/treasury/safe";
import type { Launch, TreasuryState } from "@/lib/treasury/state";
import { Part } from "./Part";

const SMALL = parseEther("1");
/** with more than this in the treasury the real move has begun, and "take it out again" would undo it */
const MOST = { mon: parseEther("5"), nfts: 3 };

/** a rehearsal nobody has to do: something small goes into the treasury and comes out again with two signatures */
export function Trial({ launch, state, main, held, ask }: { launch: Launch; state: TreasuryState; main: Address; held?: Held; ask: (a: Ask) => void }) {
  const { data: money } = useBalances(launch.treasury);
  const { data: nfts } = useNfts(launch.treasury);
  const { data: waiting } = useWaiting(launch);
  const [wanted, setWanted] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const [sign, setSign] = useState<Ask | null>(null);
  const [seen, setSeen] = useState(false);

  const inside = nfts?.ids ?? [];
  const holds = (money?.mon ?? 0n) > 0n || inside.length > 0;
  if (holds && !seen) setSeen(true);
  const queue = (waiting ?? []).filter((w) => w.tx.nonce >= state.nonce);
  const out = [...(money?.mon ? [sendMon(main, money.mon)] : []), ...inside.map((x) => sendNft(NFT_ADDRESS, launch.treasury, main, BigInt(x)))];
  // signed already: a waiting transaction that takes out exactly what is in there now
  const want = holds ? toSafeTx(out, 0n) : null;
  const coming = !!want && queue.some(({ tx }) => isAddressEqual(tx.to, want.to) && tx.value === want.value && tx.data.toLowerCase() === want.data.toLowerCase());
  const open = wanted || holds;
  const id = picked !== null && held?.ids.includes(picked) ? picked : held?.ids.at(-1);
  const what = [money?.mon ? `${mon(money.mon)} MON` : "", ...inside.map((x) => `NFT #${x}`)].filter(Boolean).join(" and ");

  if ((money?.mon ?? 0n) > MOST.mon || inside.length > MOST.nfts) return null;
  return (
    <div className="rounded-[var(--r-lg)] border border-line bg-bg-2 p-4">
      <h3 className="text-[15.5px] font-semibold">Try it with something small first</h3>
      <p className="mt-1.5 text-[14.5px] text-dim">
        Send 1 MON and one NFT into the treasury, then take them out again with two signatures. It costs only small fees, and you can skip it.
      </p>
      {seen && !holds && money && nfts && (
        <div className="mt-3"><Note tone="ok">It worked. What went in is back in the main wallet, so you can go on.</Note></div>
      )}
      {!open ? (
        <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={() => setWanted(true)}>Try it</button>
      ) : (
        <ol className="mt-4 space-y-3 text-[14.5px] text-dim">
          <Part n={1} text="Send 1 MON in." done={!!money && money.mon > 0n}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!money}
              onClick={() =>
                ask({
                  kind: "send",
                  title: "Send 1 MON into the treasury",
                  lines: [
                    { tone: "plain", text: "Sends 1 MON from the main wallet to the treasury, as a trial." },
                    { tone: "plain", text: "Getting it out again takes two signatures." },
                  ],
                  toName: "The treasury",
                  tx: sendMon(launch.treasury, SMALL),
                  from: main,
                  done: "1 MON is in the treasury",
                })
              }
            >
              Check and send 1 MON
            </button>
          </Part>
          <Part n={2} text="Send one NFT in. It comes back to the main wallet." done={inside.length > 0}>
            {id !== undefined && nfts && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 text-[14px]">
                  Which one
                  <select className="input !w-auto" value={id} onChange={(e) => setPicked(Number(e.target.value))}>
                    {held!.ids.map((x) => <option key={x} value={x}>#{x}</option>)}
                  </select>
                </label>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() =>
                    ask({
                      kind: "send",
                      title: `Send NFT #${id} into the treasury`,
                      lines: [
                        { tone: "plain", text: `Sends Simp Cult NFT #${id} from the main wallet to the treasury ${launch.treasury}, as a trial.` },
                        { tone: "plain", text: "Getting it out again takes two signatures." },
                      ],
                      toName: "The Simp Cult NFT contract",
                      tx: sendNft(NFT_ADDRESS, main, launch.treasury, BigInt(id)),
                      from: main,
                      done: `NFT #${id} is in the treasury`,
                    })
                  }
                >
                  Check and send it
                </button>
              </div>
            )}
          </Part>
          <Part n={3} text={holds ? `Take ${what} out again: the main wallet signs first.` : "Take it out again: the main wallet signs first."} done={coming} off={!holds}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!waiting || !money || !nfts}
              onClick={() => setSign({ kind: "sign", title: "Take the trial out again", launch, state, tx: toSafeTx(out, nextNonce(state, waiting!)) })}
            >
              Check and sign
            </button>
          </Part>
          <Part n={4} text="The second or the backup key signs it too. That is free, it needs no MON. Then the main wallet presses Send." off={!coming}>
            <Copy text={`${location.origin}/treasury?launcher=${launch.launcher}`} label="Copy the link for the other key" />
          </Part>
        </ol>
      )}
      {queue.length > 0 && <div className="mt-4"><WaitingList launch={launch} state={state} /></div>}
      <Confirm ask={sign} onClose={() => setSign(null)} />
    </div>
  );
}
