import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { StakeDesk } from "@/components/staking/StakeDesk";
import s from "@/components/staking/staking.module.css";
import { LINKS, explorerAddress } from "@/lib/config";
import { PLAY } from "@/lib/server/playrules";
import { SPINS } from "@/lib/shop/prices";
import { EXTRA_SPINS, NOT_THESE, STAKE_ASSETS, STAKING_CONFIG, STAKING_STATUS, isTokenAsset, stakingLive, type StakeAssetId } from "@/lib/staking/config";
import { STABLE } from "@/lib/staking/rules";

export const metadata: Metadata = {
  title: "Stake",
  description: "Earn points without playing: stake a Chog, Molandak or Moncock and it runs for you, or stake a partner NFT for 90 slot spins a day. Under audit and control check – coming soon.",
};

const n = (x: number) => x.toLocaleString("en-US");
const { house, reward, energy } = STABLE;
const contract = (file: string) => `${LINKS.github}/blob/main/contracts/src/${file}`;

export default function StakePage() {
  const live = stakingLive();
  return (
    <section className="page max-w-5xl">
      <PageHeader
        eyebrow="Stake and earn"
        title="Earn points without playing"
        lead="Stake an animal and it fights or races for you. Stake a partner NFT and you get more spins. It stays yours, and you can take it back any time."
        aside={live ? undefined : <span className="pill pill-warn">{STAKING_STATUS}</span>}
      />
      <div className={s.desk}>
        <section className={s.two} aria-label="Two ways to earn">
          <div className={`glass ${s.panel}`}>
            <h2 className="t-h3">Your animal plays for you</h2>
            <p className={s.big}>{n(reward.min)} to {n(reward.max)} points a win</p>
            <ul className={s.list}>
              <li><b>Chog Fight:</b> one Chog Genesis NFT, or 1,000,000 CHOG.</li>
              <li><b>Molandak Derby:</b> 1,000,000 MOLANDAK.</li>
              <li><b>Moncock Fight:</b> 1,000,000 MONCOCK.</li>
            </ul>
            <p className={s.small}>Each NFT or million is one animal. It never leaves your name: only the wallet that staked it can take it out.</p>
          </div>
          <div className={`glass ${s.panel}`}>
            <h2 className="t-h3">More slot spins every day</h2>
            <p className={s.big}>{PLAY.spins.most} spins a day, not {PLAY.spins.day}</p>
            <ul className={s.list}>
              <li>Stake one <b>r3tard</b>, one <b>skrumpey</b> or one <b>10k Squad</b> NFT.</li>
              <li>You get <b>+{EXTRA_SPINS} spins every day</b> on top of the usual {PLAY.spins.day}, and no hourly limit.</li>
              <li>It counts once per wallet, however many you stake.</li>
              {STAKE_ASSETS.squad.needsListing && <li>The 10k Squad’s NFTs can only be staked once that team approves our contract.</li>}
            </ul>
            <p className={s.small}>Nothing to stake? {SPINS.mon} MON adds {SPINS.spins} spins once, below.</p>
          </div>
        </section>

        <section aria-labelledby="how">
          <h2 id="how" className="t-h2">How a staked animal earns</h2>
          <div className={s.three}>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">1. Send it in</h3>
              <p className="t-body">Every game has a staked round every three hours. Your animal takes a runner’s place by itself. You don’t have to be here.</p>
            </div>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">2. It wins or it doesn’t</h3>
              <p className="t-body">
                The house puts {n(house.min)} to {n(house.max)} points on the round, always shown as the house’s stake. If your animal wins, {n(reward.min)} to {n(reward.max)} of it is yours. If it loses, you lose nothing.
              </p>
            </div>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">3. Let it rest</h3>
              <p className="t-body">
                Each run costs {energy.run}% energy and an hour’s rest brings back {energy.perHour}%. A tired animal gets the long shots and wins less. When to rest it is your call.
              </p>
            </div>
          </div>
          <ul className={`${s.list} mt-5`}>
            <li>Staked animals never change a round’s odds or its result. They take runners that were in it anyway.</li>
            <li>Points come from a fixed supply, so staked animals can win at most {n(STABLE.dayCeiling)} points a day in each game.</li>
            <li>A wallet can have {STABLE.maxPlaying} animals playing in a game. With more animals than places, the one that waited longest goes first.</li>
            <li>A resting animal earns nothing, and a playing one may not win. Points have no promised value.</li>
          </ul>
        </section>

        <StakeDesk status={STAKING_STATUS} />

        <Letter live={live} />
      </div>
    </section>
  );
}

/** the write-up for the projects whose NFTs and tokens would be staked */
function Letter({ live }: { live: boolean }) {
  const assets = Object.entries(STAKE_ASSETS) as [StakeAssetId, (typeof STAKE_ASSETS)[StakeAssetId]][];
  const deployed = Object.entries(STAKING_CONFIG.contracts).filter(([, a]) => BigInt(a) !== 0n);
  return (
    <details className={s.letter} id="audit">
      <summary>
        <h2 className="t-h3">For the projects: request for verification and audit</h2>
        {!live && <span className="pill pill-warn">{STAKING_STATUS}</span>}
      </summary>
      <div className={s.body}>
        <section>
          <p>To the teams and communities of Chog, Molandak, Moncock, r3tards, skrumpeys and The 10k Squad,</p>
          <p>
            Simp Cult has built a staking mode that would hold your holders’ NFTs and tokens. Before it opens, we ask you to verify every asset listed here and to audit the contracts that would hold them. Staking stays closed until those checks are done and what they find has been fixed.
          </p>
          <p>This is a request, not a sign of partnership or approval. No project below has signed off on it yet.</p>
        </section>

        <section>
          <h3 className="t-h3">1. The assets to verify</h3>
          <p>Please confirm that each address is your official contract on Monad (chain 143).</p>
          <table className={s.table}>
            <thead>
              <tr><th scope="col">Asset</th><th scope="col">Stake</th><th scope="col">Address</th></tr>
            </thead>
            <tbody>
              {assets.map(([id, a]) => (
                <tr key={id}>
                  <td><b>{a.name}</b></td>
                  <td>{isTokenAsset(id) ? "1,000,000 tokens" : "1 NFT"}, for {a.role === "spins" ? "spins" : "an animal"}</td>
                  <td className={s.addr}><a className="link mono" href={explorerAddress(a.address)} target="_blank" rel="noreferrer">{a.address}</a></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3">These are not accepted:</p>
          <ul className={s.list}>
            {Object.entries(NOT_THESE).map(([a, why]) => (
              <li key={a} className={s.addr}><span className="mono">{a}</span>: {why}</li>
            ))}
          </ul>
        </section>

        <section>
          <h3 className="t-h3">2. The contracts to audit</h3>
          <ul className={s.list}>
            <li><a className="link" href={contract("SimpNftStaking.sol")} target="_blank" rel="noreferrer">SimpNftStaking.sol</a>: holds the NFTs of the four collections.</li>
            <li><a className="link" href={contract("SimpTokenStaking.sol")} target="_blank" rel="noreferrer">SimpTokenStaking.sol</a>: one copy for each token (CHOG, MOLANDAK, MONCOCK).</li>
          </ul>
          <p>
            {deployed.length === 0
              ? "They have not been launched. Their addresses will be listed here when they are, with the source verified on the explorer."
              : "Launched at:"}
          </p>
          {deployed.length > 0 && (
            <ul className={s.list}>
              {deployed.map(([k, a]) => (
                <li key={k} className={s.addr}>{k}: <a className="link mono" href={explorerAddress(a)} target="_blank" rel="noreferrer">{a}</a></li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h3 className="t-h3">3. What we say they do, and ask you to disprove</h3>
          <ol className={`${s.list} ${s.steps}`}>
            <li>Only the wallet that staked an NFT or tokens can take them out. Nobody else can, Simp Cult included.</li>
            <li>There is no owner, admin, pause, upgrade, fee or time lock.</li>
            <li>Taking back works at any time, in one transaction, even if this website is gone, as long as the asset’s own contract lets it move.</li>
            <li>The website only reads these contracts. It never asks for permission over more than the NFT or the amount being staked.</li>
          </ol>
        </section>

        <section>
          <h3 className="t-h3">4. How a stake is checked</h3>
          <ol className={`${s.list} ${s.steps}`}>
            <li>The player signs in with their wallet, then stakes from that same wallet.</li>
            <li>For an NFT, our server asks the staking contract who staked that number. For tokens, it asks how many whole millions the wallet has in the contract.</li>
            <li>It asks again when a staked round is counted, and before extra spins are given. A stake that has been taken out no longer counts.</li>
            <li>If Monad can’t be read, nothing is granted and nothing is paid until it can.</li>
          </ol>
        </section>

        <section>
          <h3 className="t-h3">5. Known limits</h3>
          <ul className={s.list}>
            <li>Some of these NFTs and tokens run on contracts their own teams can change. A change there could affect a staked asset, and our contracts can’t prevent that: a token that pauses, or blocks the staking contract, can’t be taken out until that is lifted. Please tell us who holds that power.</li>
            <li>
              <b>The 10k Squad:</b> this collection only lets contracts its own team has approved move its NFTs. In our test a stake was refused, and it worked both ways once approval was simulated. We ask the team to review our contract and, if they are satisfied, to approve it. It has to stay approved, because taking an NFT back asks the same check.
            </li>
            <li>An NFT sent straight to the contract, without using its stake function, is stuck there for good. Nobody can rescue it.</li>
            <li>Our own tests have passed. They don’t replace your review.</li>
          </ul>
        </section>

        <section>
          <h3 className="t-h3">6. How to answer</h3>
          <p>
            Post your confirmation or findings from your project’s official account to <a className="link" href={LINKS.x} target="_blank" rel="noreferrer">@monadsimpcult</a>. Please report anything that could put assets at risk privately first. The code is <a className="link" href={LINKS.github} target="_blank" rel="noreferrer">public</a>, and the points rules are on the <Link className="link" href="/portal">Earn page</Link>.
          </p>
        </section>
      </div>
    </details>
  );
}
