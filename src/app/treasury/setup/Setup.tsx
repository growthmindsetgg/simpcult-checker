"use client";

import { useQuery } from "@tanstack/react-query";
import { getAddress, isAddressEqual, zeroAddress } from "viem";
import Link from "next/link";
import { useState } from "react";
import { useAccount } from "wagmi";
import { Confirm, type Ask } from "@/components/treasury/Confirm";
import { Addr, Note } from "@/components/treasury/Bits";
import { Step } from "@/components/treasury/Step";
import { NFT_ADDRESS } from "@/lib/config";
import { nftAbi } from "@/lib/treasury/abi";
import { useFewMover, useNfts, useRights } from "@/lib/treasury/holdings";
import { useMonad, useTreasury } from "@/lib/treasury/hooks";
import type { Launch, TreasuryState } from "@/lib/treasury/state";
import { useMounted } from "@/lib/useMounted";
import { Connect, Create, Keys } from "./Before";
import { Finish, Funds, Nfts, Ownership, Tests } from "./After";
import { RESERVED, useSaved } from "./saved";
import { currentStep, FEW } from "./step";

export function Setup({ live }: { live: Launch | null }) {
  const mounted = useMounted();
  // everything below depends on the wallet and on what this browser remembers
  return mounted ? <Steps live={live} /> : <div className="mt-10 h-96" />;
}

function Steps({ live }: { live: Launch | null }) {
  const client = useMonad();
  const { saved, save, reset } = useSaved();
  const [ask, setAsk] = useState<Ask | null>(null);
  const owner = useQuery({
    queryKey: ["setup", "owner"],
    queryFn: async () => getAddress(await client.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "owner" })),
    refetchInterval: 20_000,
    enabled: !live,
  });
  const found = useQuery({
    queryKey: ["setup", "launch", saved.launcher],
    queryFn: async () => {
      // the launcher's code is only needed here, so it is only loaded here
      const { findLaunch, readLaunch } = await import("@/lib/treasury/discover");
      return (await findLaunch(client)) ?? (saved.launcher ? await readLaunch(client, saved.launcher) : null);
    },
    enabled: !live,
    // while a new treasury is being created the last answer stays, so the page doesn't jump
    placeholderData: (prev) => prev,
    refetchInterval: (q) => (q.state.data ? false : 6_000),
  });
  const launch = live ?? found.data ?? null;
  const treasury = useTreasury(launch);
  const state = treasury.data;
  const main = launch?.settings.mainWallet ?? owner.data;
  const nfts = useNfts(main, launch?.mover);
  const { data: few } = useFewMover(launch);
  // a permission that is already given says more than what this browser remembers
  const keep = saved.few || few?.approved ? FEW : Number(launch?.settings.keep ?? RESERVED);
  const rights = useRights(launch, state?.ownsNft);
  const { address } = useAccount();
  const connected = !!address && !!main && isAddressEqual(address, main);

  const problem = owner.error ?? found.error ?? treasury.error;
  const waiting = !main || (!live && found.isPending) || (!!launch && !state);
  const step = waiting ? 0 : currentStep({ launch, state, connected, saved, nfts: nfts.data, few, keep });

  return (
    <div className="mt-10">
      {problem && <div className="mb-6"><Note tone="bad">Monad didn&apos;t answer just now. Trying again by itself.</Note></div>}
      {waiting && !problem && <p className="mb-6 text-mute" aria-live="polite">Reading the chain…</p>}
      {launch && state && changed(launch, state) && (
        <div className="mb-6"><Note>The signers have changed since the setup. The steps below show the keys it started with, and the treasury&apos;s own page shows who signs now.</Note></div>
      )}
      <ol className="space-y-4" aria-label="Setup steps">
        <Step n={1} step={step} title="Connect the main wallet" summary={main && <span className="mono break-all">{main}</span>}>
          {main && <Connect main={main} />}
        </Step>
        <Step
          n={2}
          step={step}
          title="Add the second key and a backup key"
          summary={
            <span className="block space-y-1">
              <span className="mono block break-all">{launch?.settings.secondKey ?? saved.second}</span>
              {(launch ? !isAddressEqual(launch.settings.backupKey, zeroAddress) : saved.backup) && (
                <span className="mono block break-all">{launch?.settings.backupKey ?? saved.backup}</span>
              )}
            </span>
          }
        >
          {main && <Keys main={main} saved={saved} save={save} />}
        </Step>
        <Step n={3} step={step} title="Create the treasury" summary={launch && <Addr a={launch.treasury} />}>
          {main && <Create main={main} saved={saved} save={save} ask={setAsk} />}
        </Step>
        <Step n={4} step={step} title="Try every key" summary="Every signer has signed for the treasury, and it worked.">
          {launch && state && <Tests launch={launch} state={state} />}
        </Step>
        <Step n={5} step={step} title="Move the NFT contract, with the metadata and image rights" summary="The treasury owns the NFT contract. Only it can change the metadata and images now.">
          {launch && state && main && <Ownership launch={launch} state={state} main={main} ask={setAsk} />}
        </Step>
        <Step n={6} step={step} title="Bring in the money from another wallet" summary="Done. The main wallet's own MON and tokens stay with it.">
          {launch && state && main && <Funds launch={launch} state={state} main={main} held={nfts.data} ask={setAsk} done={() => save({ fundsDone: true })} />}
        </Step>
        <Step n={7} step={step} title={`Move the NFTs, keep ${keep}`} summary={nfts.data && `${nfts.data.ids.length} stay in the main wallet.`}>
          {launch && main && nfts.data && few && (
            <Nfts key={keep} launch={launch} main={main} held={nfts.data} few={few} keep={keep} choose={(x) => save({ few: x })} ask={setAsk} />
          )}
        </Step>
        <Step n={8} step={step} title="Final check">
          {launch && state && main && (
            <Finish
              launch={launch}
              state={state}
              main={main}
              held={nfts.data}
              few={few}
              keep={keep}
              rights={rights.data}
              back={() => save({ fundsDone: false })}
              more={() => save({ few: true })}
            />
          )}
        </Step>
      </ol>
      {!live && launch && state && !state.ownsNft && (
        <p className="mt-6 text-[14px] text-mute">
          Nothing has moved yet, so you can still leave this treasury unused and{" "}
          <button type="button" className="link" onClick={reset}>set up another one</button>.
        </p>
      )}
      {launch && (
        <p className="mt-3 text-[14px] text-mute">
          The treasury&apos;s own page: <Link className="link" href={`/treasury?launcher=${launch.launcher}`}>payments, signers and waiting transactions</Link>
        </p>
      )}
      <Confirm ask={ask} onClose={() => setAsk(null)} />
    </div>
  );
}

/** someone else signs now, or another wallet is the main one, than when the treasury was made */
function changed({ settings: s }: Launch, state: TreasuryState): boolean {
  const first = [s.mainWallet, s.secondKey, s.backupKey].filter((a) => !isAddressEqual(a, zeroAddress));
  return !isAddressEqual(s.mainWallet, state.mainWallet) || first.length !== state.owners.length || first.some((a) => !state.owners.some((o) => isAddressEqual(o, a)));
}
