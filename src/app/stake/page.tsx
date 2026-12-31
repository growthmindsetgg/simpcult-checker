import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/PageHeader";
import { StakeDesk } from "@/components/staking/StakeDesk";
import s from "@/components/staking/staking.module.css";
import { LINKS, explorerAddress } from "@/lib/config";
import { seasonBounds } from "@/lib/points/config";
import { PLAY } from "@/lib/server/playrules";
import { SPINS } from "@/lib/shop/prices";
import { EXTRA_SPINS, NOT_THESE, STAKE_ASSETS, STAKING_CONFIG, STAKING_STATUS, isTokenAsset, stakingLive, type StakeAssetId } from "@/lib/staking/config";
import { STABLE, afterRun, energyAt, rewardFor, upcoming } from "@/lib/staking/rules";
import type { LiveGame } from "@/games/arena/live/schedule";

export const metadata: Metadata = {
  title: "Stake",
  description: "Earn points without playing: stake a Chog, Molandak or Moncock and it runs for you, or stake a partner NFT for 90 slot spins a day. Under audit and control check – coming soon.",
};

const n = (x: number) => x.toLocaleString("en-US");
const { house, reward, energy } = STABLE;
const contract = (file: string) => `${LINKS.github}/blob/main/contracts/src/${file}`;
const HOUR = 3_600_000;
const OPENS = seasonBounds(STAKING_CONFIG.startSeason).start;
const opensOn = new Date(OPENS).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** the UTC times a game's staked rounds open their betting on any day */
function timesOf(game: LiveGame): string[] {
  const day = Math.ceil(OPENS / (24 * HOUR)) * 24 * HOUR;
  const out: string[] = [];
  for (let at = upcoming(game, day - 1).openAt; at < day + 24 * HOUR; at = upcoming(game, at + 1).openAt) out.push(new Date(at).toISOString().slice(11, 16));
  return out;
}

/** how rested an animal starts each round when it plays every one of them */
function neverRests(rounds: number): number[] {
  const out: number[] = [];
  for (let i = 0, a = { energy: energy.full as number, at: 0 }; i < rounds; i++) {
    const at = i * 3 * HOUR;
    out.push(Math.round(energyAt(a, at)));
    a = afterRun(a, at);
  }
  return out;
}

const GAMES: { game: LiveGame; name: string; stake: string; line: string }[] = [
  { game: "chog-fight", name: "Chog Fight", stake: "1 Chog Genesis NFT, or 1,000,000 CHOG", line: "Two Chogs in the ring until one is knocked out." },
  { game: "molandak-race", name: "Molandak Derby", stake: "1,000,000 MOLANDAK", line: "A full field of Molandaks, first past the post." },
  { game: "moncock-fight", name: "Moncock Fight", stake: "1,000,000 MONCOCK", line: "Two Moncocks in the pit until one is knocked out." },
];

const PARTS = [
  ["what", "What you can stake"],
  ["earn", "How it earns"],
  ["spins", "More spins"],
  ["steps", "Step by step"],
  ["counter", "Counter"],
  ["safety", "Safety and risks"],
  ["opening", "Before it opens"],
  ["questions", "Questions"],
  ["audit", "Audit request"],
] as const;

export default function StakePage() {
  const live = stakingLive();
  const tired = neverRests(9);
  return (
    <section className="page max-w-5xl">
      <PageHeader
        eyebrow="Stake and earn"
        title="Earn points without playing"
        lead="Stake an animal and it fights or races for you. Stake a partner NFT and you get more spins. It stays yours, and you can take it back any time."
        aside={live ? undefined : <span className="pill pill-warn">{STAKING_STATUS}</span>}
      />

      <dl className={s.facts}>
        <div><dt>A win pays</dt><dd>{n(reward.min)} to {n(reward.max)} points</dd></div>
        <div><dt>A loss costs</dt><dd>Nothing</dd></div>
        <div><dt>Slot spins a day</dt><dd>{PLAY.spins.most}, not {PLAY.spins.day}</dd></div>
        <div><dt>Take it back</dt><dd>Any time, no fee</dd></div>
      </dl>
      {!live && (
        <p className={s.closed}>
          <b>Staking is closed for now.</b> The projects check the contracts first, and it won’t open before {opensOn}. No staking contract is running yet, so don’t send an NFT or tokens to anyone who says it is.
        </p>
      )}

      <nav className={s.nav} aria-label="On this page">
        {PARTS.map(([id, name]) => <a key={id} href={`#${id}`}>{name}</a>)}
      </nav>

      <div className={s.desk}>
        <section id="what" aria-labelledby="what-h">
          <h2 id="what-h" className="t-h2">What you can stake</h2>
          <div className={s.three}>
            {GAMES.map((g) => (
              <article key={g.game} className={`glass ${s.panel} ${s.card}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a still of the game's own 3D room, pre-encoded */}
                <img src={`/games/${g.game}/stage.webp`} alt="" width={1280} height={800} loading="lazy" decoding="async" />
                <h3 className="t-h3">{g.name}</h3>
                <p className={s.stake}>{g.stake}</p>
                <p className="t-body">{g.line} Each {g.game === "chog-fight" ? "NFT or million" : "million"} is one animal.</p>
                <p className={s.small}>Staked rounds, UTC: {timesOf(g.game).join(", ")}</p>
              </article>
            ))}
          </div>
          <div className={`glass ${s.panel} mt-5`}>
            <h3 className="t-h3">For more slot spins</h3>
            <p className="t-body">One <b>r3tard</b>, one <b>skrumpey</b> or one <b>10k Squad</b> NFT. These don’t fight or race: they add {EXTRA_SPINS} spins to your day.</p>
          </div>
          <h3 className="t-h3 mt-8">The exact contracts</h3>
          <p className={`${s.small} mt-1`}>All on Monad, chain 143. Only these seven count.</p>
          <Assets />
        </section>

        <section id="earn" aria-labelledby="earn-h">
          <h2 id="earn-h" className="t-h2">How a staked animal earns</h2>
          <div className={s.three}>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">1. Send it in</h3>
              <p className="t-body">Every game has a staked round every three hours. Your animal takes a runner’s place by itself. You don’t have to be here.</p>
            </div>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">2. It wins or it doesn’t</h3>
              <p className="t-body">
                The house puts {n(house.min)} to {n(house.max)} points on the round, always shown as the house’s stake. If your animal wins, {n(reward.min)} to {n(reward.max)} points are yours. If it loses, you lose nothing.
              </p>
            </div>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">3. Let it rest</h3>
              <p className="t-body">
                Each run costs {energy.run}% energy and an hour’s rest brings back {energy.perHour}%. A tired animal gets the long shots and a smaller prize. When to rest it is your call.
              </p>
            </div>
          </div>

          <div className={`${s.two} mt-5`}>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">What a win pays</h3>
              <table className={s.pays}>
                <thead>
                  <tr><th scope="col">Energy</th>{[house.min, 17_500, house.max].map((h) => <th key={h} scope="col">House puts {n(h)}</th>)}</tr>
                </thead>
                <tbody>
                  {[100, 75, 50, 25].map((e) => (
                    <tr key={e}><th scope="row">{e}%</th>{[house.min, 17_500, house.max].map((h) => <td key={h}>{n(rewardFor(h, e, 0))}</td>)}</tr>
                  ))}
                </tbody>
              </table>
              <p className={s.small}>Points for one win. A fresh animal takes {STABLE.share * 100}% of the house’s stake.</p>
            </div>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">If it never rests</h3>
              <ol className={s.bars} aria-label="Energy at the start of each round">
                {tired.map((e, i) => (
                  <li key={i}><span className={s.bar} data-low={e < 50 || undefined} style={{ height: e }} aria-hidden /><span>{e}%</span></li>
                ))}
              </ol>
              <p className={s.small}>Energy at the start of nine rounds in a row, about a day. An animal that plays every second round starts each one at 100%.</p>
            </div>
          </div>

          <ul className={`${s.list} mt-5`}>
            <li>Staked animals never change a round’s odds or its result. They take runners that were in it anyway.</li>
            <li>A fresh animal gets one of the round’s favourites. With more animals than places, the one that waited longest goes first.</li>
            <li>A wallet can have {STABLE.maxPlaying} animals playing in a game, and a game has room for {STABLE.maxStable}.</li>
            <li>Points come from a fixed supply, so staked animals can win at most {n(STABLE.dayCeiling)} points a day in each game. After that, a win pays nothing until midnight UTC.</li>
            <li>A resting animal earns nothing, and a playing one may not win. Points have no promised value.</li>
          </ul>
        </section>

        <section id="spins" aria-labelledby="spins-h">
          <h2 id="spins-h" className="t-h2">More slot spins</h2>
          <div className={s.three}>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">Everyone</h3>
              <p className={s.big}>{PLAY.spins.day} a day</p>
              <p className="t-body">Up to {PLAY.spins.hour} an hour. Nothing to stake or pay.</p>
            </div>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">With a staked NFT</h3>
              <p className={s.big}>{PLAY.spins.most} a day</p>
              <p className="t-body">+{EXTRA_SPINS} every day while a r3tard, skrumpey or 10k Squad NFT is staked, and no hourly limit. It counts once per wallet, however many you stake.</p>
            </div>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">With {SPINS.mon} MON</h3>
              <p className={s.big}>+{SPINS.spins} once</p>
              <p className="t-body">One payment to the Simp treasury, open now. The spins are used after your free ones, up to {EXTRA_SPINS} a day, and don’t run out with time.</p>
            </div>
          </div>
          <p className={`${s.small} mt-3`}>{PLAY.spins.most} a day is the most for any wallet, staked and bought together.</p>
        </section>

        <section id="steps" aria-labelledby="steps-h">
          <h2 id="steps-h" className="t-h2">Step by step</h2>
          <div className={`${s.two} mt-5`}>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">To stake</h3>
              <ol className={`${s.list} ${s.steps}`}>
                <li>Connect the wallet that holds the NFT or tokens, and sign in with it.</li>
                <li>At the counter, pick what you’re staking. Type the NFT’s number, or how many millions, 1 to 10.</li>
                <li>Your wallet asks twice. First you allow the contract to take that one NFT or that exact amount, nothing more. Then you stake it.</li>
                <li>Press <b>Send in to play</b> for an animal, or <b>Use for spins</b> for a partner NFT. Until you do, it’s staked but does nothing.</li>
              </ol>
            </div>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">To rest it or take it back</h3>
              <ol className={`${s.list} ${s.steps}`}>
                <li><b>Rest:</b> press rest beside your animal. It costs nothing and it stays staked. While a staked round is on, wait the few minutes until it’s over.</li>
                <li><b>Take back:</b> pick it at the counter and press take back. Your wallet asks once.</li>
                <li>It’s back in your wallet as soon as Monad confirms, usually within seconds. There is no waiting time and no fee from us, only Monad’s network fee.</li>
                <li>What it already won stays yours. A round it was still in no longer counts.</li>
              </ol>
            </div>
          </div>
        </section>

        <div id="counter" className={s.desk}>
          <StakeDesk status={STAKING_STATUS} />
        </div>

        <section id="safety" aria-labelledby="safety-h">
          <h2 id="safety-h" className="t-h2">Safety and risks</h2>
          <div className={`${s.two} mt-5`}>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">Who can take it out</h3>
              <p className="t-body">Only the wallet that staked it. The contracts are written with no owner, no admin, no pause, no upgrade, no fee and no lock, so Simp Cult can’t move a stake either.</p>
              <p className="t-body">Taking back works straight from the contract too, even if this website is gone.</p>
            </div>
            <div className={`glass ${s.panel}`}>
              <h3 className="t-h3">How we check it’s yours</h3>
              <ol className={`${s.list} ${s.steps}`}>
                <li>You sign in with your wallet, then stake from that same wallet.</li>
                <li>Our server asks the contract who staked that NFT, or how many whole millions your wallet has in it.</li>
                <li>It asks again when a staked round is counted and before extra spins are given.</li>
                <li>If Monad can’t be read, nothing is granted or paid until it can.</li>
              </ol>
            </div>
          </div>
          <h3 className="t-h3 mt-8" id="risks">What can go wrong</h3>
          <ul className={`${s.list} mt-3`}>
            <li><b>A mistake in the contracts.</b> Our tests have passed, but tests can miss things. That is why we ask for an audit before opening. An audit lowers this risk and doesn’t remove it.</li>
            <li><b>The asset’s own team.</b> Some of these NFTs and tokens run on contracts their teams can change. If one is paused, or blocks our contract, a stake can’t come out until that is lifted. We can’t prevent it.</li>
            <li><b>The 10k Squad.</b> Their NFTs only move through contracts their team has approved. They can’t be staked until ours is on that list, and it has to stay there for them to come back.</li>
            <li><b>Sending straight to the contract.</b> An NFT or tokens sent there without the stake step are stuck for good. Nobody can rescue them. Always use the counter.</li>
            <li><b>A lost wallet.</b> Only the wallet that staked can take back, so nobody can help if you lose its key.</li>
            <li><b>Prices move.</b> What you stake can lose value while it’s staked, and points have no promised value.</li>
          </ul>
        </section>

        <section id="opening" aria-labelledby="opening-h">
          <h2 id="opening-h" className="t-h2">Before it opens</h2>
          <ol className={s.road}>
            <li data-state="done"><b>Built and tested</b><span>The contracts, the checks and this page. The code is public.</span></li>
            <li data-state={live ? "done" : "now"}><b>Audit and control check</b><span>Each project confirms its addresses and reviews the contracts.</span></li>
            <li data-state={live ? "done" : undefined}><b>Fixes</b><span>Anything they find is fixed and checked again.</span></li>
            <li data-state={live ? "done" : undefined}><b>Launch</b><span>The contracts go on Monad, with their source verified and their addresses listed here.</span></li>
            <li data-state={live ? "done" : undefined}><b>Approval by The 10k Squad</b><span>Their team decides whether our contract may hold their NFTs.</span></li>
            <li data-state={live ? "now" : undefined}><b>Staking opens</b><span>Not before {opensOn}, when season {STAKING_CONFIG.startSeason} starts.</span></li>
          </ol>
        </section>

        <section id="questions" aria-labelledby="questions-h">
          <h2 id="questions-h" className="t-h2">Questions</h2>
          <div className={s.faq}>
            <Ask q="Do I still own what I stake?">Yes. The contract holds it and remembers your wallet. Nobody else can take it out. While it’s staked it isn’t in your wallet, so you can’t sell or send it.</Ask>
            <Ask q="Can I lose my animal in a fight or race?">No. A loss pays nothing and costs some energy. The NFT or tokens are never at stake in the round.</Ask>
            <Ask q="Can I stake fewer than 1,000,000 tokens?">You can, but only whole millions count as animals. 2,500,000 CHOG is two Chogs.</Ask>
            <Ask q="Can I bet on a round my animal is in?">Yes, with your own points, like anyone else. The odds are the same for everybody.</Ask>
            <Ask q="How much will I earn?">Nobody can say. It depends on wins, on how rested your animal is, on how many others are playing and on the daily limit.</Ask>
            <Ask q="Does my Simp Cult NFT need staking?">No. It earns in the holders’ pool from your own wallet. The <Link className="link" href="/portal">Earn page</Link> shows how.</Ask>
            <Ask q="Are the Molandaks NFTs accepted?">No. For the Molandak Derby, only 1,000,000 MOLANDAK tokens count.</Ask>
            <Ask q="Can one NFT give spins to several wallets?">No. An NFT counts for one wallet a day.</Ask>
          </div>
        </section>

        <Letter live={live} />
      </div>
    </section>
  );
}

function Ask({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <details>
      <summary>{q}</summary>
      <p>{children}</p>
    </details>
  );
}

function Assets() {
  const assets = Object.entries(STAKE_ASSETS) as [StakeAssetId, (typeof STAKE_ASSETS)[StakeAssetId]][];
  return (
    <>
      <table className={`${s.table} mt-3`}>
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
      <p className={`${s.small} mt-3`}>Lookalikes that are never accepted:</p>
      <ul className={`${s.list} ${s.small} mt-1`}>
        {Object.entries(NOT_THESE).map(([a, why]) => (
          <li key={a} className={s.addr}><span className="mono">{a}</span>: {why}</li>
        ))}
      </ul>
    </>
  );
}

const TOKEN_ASK = "say whether the token has a transfer fee, a changing balance, a pause, a blocklist or a wallet limit, and who controls it";
const NFT_ASK = "say who can pause, block or change transfers of the NFTs";
/** what each project is asked, beside the audit itself */
const ASKS: { who: string; ids: StakeAssetId[]; file: string; ask: string }[] = [
  { who: "Chog", ids: ["chog", "chogToken"], file: "both contracts", ask: `${TOKEN_ASK}; ${NFT_ASK}` },
  { who: "Molandak", ids: ["molandak"], file: "SimpTokenStaking.sol", ask: TOKEN_ASK },
  { who: "Moncock", ids: ["moncock"], file: "SimpTokenStaking.sol", ask: TOKEN_ASK },
  { who: "r3tards", ids: ["r3tards"], file: "SimpNftStaking.sol", ask: NFT_ASK },
  { who: "skrumpeys", ids: ["skrumpeys"], file: "SimpNftStaking.sol", ask: NFT_ASK },
  { who: "The 10k Squad", ids: ["squad"], file: "SimpNftStaking.sol", ask: "if you are satisfied, add our launched contract to your list of approved contracts and keep it there" },
];

/** the write-up for the projects whose NFTs and tokens would be staked */
function Letter({ live }: { live: boolean }) {
  const deployed = Object.entries(STAKING_CONFIG.contracts).filter(([, a]) => BigInt(a) !== 0n);
  return (
    <details className={s.letter} id="audit" open>
      <summary>
        <h2 className="t-h3">For the projects: request for verification and audit</h2>
        {!live && <span className="pill pill-warn">{STAKING_STATUS}</span>}
      </summary>
      <div className={s.body}>
        <section>
          <p>To the teams and communities of Chog, Molandak, Moncock, r3tards, skrumpeys and The 10k Squad,</p>
          <p>
            Simp Cult has built a staking mode that would hold your holders’ NFTs and tokens. Before it opens, we ask you to verify every asset listed on this page and to audit the contracts that would hold them. Staking stays closed until those checks are done and what they find has been fixed.
          </p>
          <p>This is a request, not a sign of partnership or approval. No project below has signed off on it yet.</p>
        </section>

        <section>
          <h3 className="t-h3">1. What we ask each project</h3>
          <p>Please confirm from your official account that <a className="link" href="#what">the addresses above</a> are yours on Monad (chain 143), then:</p>
          <table className={`${s.table} mt-3`}>
            <thead>
              <tr><th scope="col">Project</th><th scope="col">Confirm</th><th scope="col">Audit</th><th scope="col">And please</th></tr>
            </thead>
            <tbody>
              {ASKS.map((a) => (
                <tr key={a.who}>
                  <td><b>{a.who}</b></td>
                  <td data-label="Confirm">{a.ids.map((id) => STAKE_ASSETS[id].name + (isTokenAsset(id) ? " token" : " NFT")).join(" and ")}</td>
                  <td data-label="Audit">{a.file}</td>
                  <td data-label="Please">{a.ask}.</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section>
          <h3 className="t-h3">2. The contracts to audit</h3>
          <ul className={s.list}>
            <li><a className="link" href={contract("SimpNftStaking.sol")} target="_blank" rel="noreferrer">SimpNftStaking.sol</a>: holds the NFTs of the four collections.</li>
            <li><a className="link" href={contract("SimpTokenStaking.sol")} target="_blank" rel="noreferrer">SimpTokenStaking.sol</a>: one copy for each token (CHOG, MOLANDAK, MONCOCK).</li>
            <li><a className="link" href={`${LINKS.github}/tree/main/contracts/test`} target="_blank" rel="noreferrer">Our tests</a>, including one against a copy of Monad with the real NFTs and tokens.</li>
            <li><a className="link" href={`${LINKS.github}/blob/main/docs/v0.9/staking-and-upgrades.md`} target="_blank" rel="noreferrer">The technical notes</a>: how a stake is verified, counted and paid.</li>
          </ul>
          <p>
            {deployed.length === 0
              ? "The contracts have not been launched. Their addresses will be listed here when they are, with the source verified on the explorer."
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
          <h3 className="t-h3">4. Known limits</h3>
          <p>They are listed under <a className="link" href="#risks">what can go wrong</a>. Two matter most to you:</p>
          <ul className={`${s.list} mt-3`}>
            <li>A change, pause or block in your own contract could hold a staked asset, and ours can’t prevent it. Please tell us who has that power.</li>
            <li>
              <b>The 10k Squad:</b> in our test a stake was refused, and it worked both ways once approval was simulated. Approval has to stay in place, because taking an NFT back asks the same check.
            </li>
          </ul>
        </section>

        <section>
          <h3 className="t-h3">5. How to answer</h3>
          <p>
            Post your confirmation or findings from your project’s official account to <a className="link" href={LINKS.x} target="_blank" rel="noreferrer">@monadsimpcult</a>. Please report anything that could put assets at risk privately first.
          </p>
        </section>
      </div>
    </details>
  );
}
