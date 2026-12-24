import Image from "next/image";
import Link from "next/link";
import { MONAD_CARD_ENABLED, POINTS_CONFIG, POOLS, seasonBudget, type PoolId } from "@/lib/points/config";
import { LINKS } from "@/lib/config";
import { paths } from "@/lib/nft/media";
import { Heart } from "@/components/Logo";
import { STOPS, type StopId } from "@/tour/plan";
import { TourLink } from "@/tour/TourLink";
import { Dealt } from "./Dealt";
import s from "./home.module.css";

/*
 * The home page after the hero, one layout per section (no repeated template):
 *   earn    night band   three slips dealt across the counter
 *   house   lavender     one cream pay-table card
 *   lore    Monad fill   one compact strip of dates
 *   wall    lavender     the collection, full bleed (the only plates on the page)
 *   tour    night        one wide picture of the 3D casino, and ways into its rooms
 * The closing call lives in the footer.
 */

const whole = new Intl.NumberFormat("en");
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const R = POINTS_CONFIG.rewards;
const pct = (p: PoolId) => POINTS_CONFIG.poolBps[p] / 100;
/** the day's pot is split by shares: one check-in is 1 share, everything else is quoted against it */
const shares = (weight: number) => whole.format(Math.round(weight / R.checkin.base));
const plural = (weight: number) => (Math.round(weight / R.checkin.base) === 1 ? "share" : "shares");

/* ── how to earn: three slips of different stock ─────────────── */
export function Earn() {
  const cap = 1 + R.checkin.maxStreakBonus;
  const capDay = Math.round(R.checkin.maxStreakBonus / R.checkin.streakBonusPerDay) + 1;
  return (
    <section id="earn" className={`section ${s.earn}`} aria-labelledby="earn-title">
      <div className="shell">
        <header className={s.earnHead}>
          <h2 id="earn-title" className={s.sectionTitle}>
            How to earn SIMP&nbsp;Points
          </h2>
          <p className={s.earnLead}>
            Three things earn points. Each day’s pot is split by shares among everyone who takes part, so quiet days pay more per
            share.
          </p>
          <p className={s.earnNote}>Add your Telegram to earn 3× shares on every check-in and post.</p>
          <Link href="/portal" className={`link tap ${s.earnLink}`}>
            Open the portal
          </Link>
        </header>

        <Dealt className={s.slips}>
          {/* 1 · the daily habit: the biggest slip, because it's the one that matters */}
          <article className={`${s.ticket} ${s.ticketA}`} aria-labelledby="t-checkin">
            <div className={s.paper}>
              <div className={s.ticketBody}>
                <p className={s.ticketSerial}>Daily, resets 00:00 UTC</p>
                <h3 id="t-checkin" className={s.ticketTitle}>
                  Check in today
                </h3>
                <dl className={s.ledger}>
                  <div>
                    <dt>Check-in</dt>
                    <dd>
                      {shares(R.checkin.base)} {plural(R.checkin.base)}
                    </dd>
                  </div>
                  <div>
                    <dt>Streak bonus</dt>
                    <dd>+{Math.round(R.checkin.streakBonusPerDay * 100)}% a day</dd>
                  </div>
                  <div>
                    <dt>Maximum</dt>
                    <dd>
                      {cap}× from day {capDay}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className={s.ticketStub} aria-hidden>
                <span>Check in</span>
              </div>
              <span className={s.stamp} aria-hidden>
                <Heart className={s.stampHeart} />
                Daily
              </span>
            </div>
          </article>

          {/* 2 · posting */}
          <article className={`${s.ticket} ${s.ticketB}`} aria-labelledby="t-post">
            <div className={s.paper}>
              <div className={s.ticketBody}>
                <p className={s.ticketSerial}>Up to {R.xPost.dailyCap} a day</p>
                <h3 id="t-post" className={s.ticketTitle}>
                  Post on X
                </h3>
                <p className={s.ticketNote}>
                  Post about Simp Cult, then submit the link in the portal. The bot checks it, pays a slice now and the rest
                  from today’s pot (paid at midnight UTC).
                </p>
                <p className={s.ticketBig}>
                  {shares(R.xPost.reward)}
                  <small> {plural(R.xPost.reward)} per post</small>
                </p>
              </div>
            </div>
          </article>

          {/* 3 · alpha: brass, because a human reads it */}
          <article className={s.plaque} aria-labelledby="t-alpha">
            <p className={s.plaqueKicker}>Reviewed weekly by the team</p>
            <h3 id="t-alpha" className={s.plaqueTitle}>
              Share alpha
            </h3>
            <p className={s.plaqueNote}>
              A thread, a tool or a find worth reading. Earns up to <b>{shares(R.alpha.max)} shares</b> of today’s pot.
            </p>
          </article>
        </Dealt>
      </div>
    </section>
  );
}

/* ── where the points go: one printed pay table ───────────────────────── */
const POOL_COPY: Record<PoolId, { name: string; body: string }> = {
  active: {
    name: "Active simps",
    body: "Holders who take part: check-ins, posts and alpha. 10% goes into the daily pot (paid at midnight UTC). 90% is the season-end bonus, shared by holders who make a claim post in the last 48 hours.",
  },
  holding: {
    name: "Loyal holders",
    body: "For holding. Counted in days you’ve held each NFT and paid once, at season end. Hold through 5 surprise snapshots.",
  },
  monad: {
    name: "Community",
    body: MONAD_CARD_ENABLED
      ? "Monad Card holders (9%), and active Monad users with 50+ transactions or holders of a listed NFT or memecoin (1%; the list is on the points page). Say “simp” on X and submit the post. Same split: a daily pot and a season-end bonus."
      : "Active Monad users with 50+ transactions, and holders of a listed NFT or memecoin (the list is on the points page). Say “simp” on X and submit the post. Monad Card holders join when the card opens.",
  },
};

export function House() {
  const seasons = Array.from({ length: 6 }, (_, i) => ({ n: i + 1, budget: seasonBudget(i + 1) }));
  const weeks = POINTS_CONFIG.season.lengthDays / 7;
  return (
    <section id="house" className={`section band-lav on-light ${s.house}`} aria-labelledby="house-title">
      <div className="shell">
        <article className={s.card}>
          <header className={s.cardHead}>
            <h2 id="house-title" className={s.cardTitle}>
              Where the points go
            </h2>
            <p className={s.cardLead}>
              <span className={s.cardFigure}>{whole.format(POINTS_CONFIG.supply)}</span> SIMP&nbsp;Points in total, ever, shared
              between three groups and paid out season by season.
            </p>
          </header>

          <div className={s.cardGrid}>
            <div>
              <h3 className={`t-caps ${s.cardLabel}`}>Who gets them</h3>
              <dl className={s.split}>
                {POOLS.map((p) => (
                  <div key={p} className={s.splitRow}>
                    <dt>
                      <span className={s.splitName}>{POOL_COPY[p].name}</span>
                      <span className={s.splitLeader} aria-hidden />
                      <span className={s.splitNum}>
                        {pct(p)}
                        <span className={s.splitPct}>%</span>
                      </span>
                    </dt>
                    <dd>{POOL_COPY[p].body}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className={s.seasonsCol}>
              <h3 className={`t-caps ${s.cardLabel}`}>What each season pays</h3>
              <p className={s.seasonCopy}>
                Season 1 pays out {compact.format(seasons[0].budget)} points. Each season lasts {weeks} weeks, and the next one pays
                half as much. The points never run dry and never go over the total.
              </p>
              <figure className={s.chips}>
                <div className={s.chipRow}>
                  {seasons.map((x) => {
                    const count = Math.max(1, Math.round(22 * (x.budget / seasons[0].budget)));
                    return (
                      <div key={x.n} className={s.chipCol}>
                        <div className={s.stack} style={{ "--n": count } as React.CSSProperties}>
                          {Array.from({ length: count }, (_, k) => (
                            <i key={k} />
                          ))}
                        </div>
                        <span className={s.chipVal}>{compact.format(x.budget)}</span>
                        <span className={s.chipSeason}>S{x.n}</span>
                      </div>
                    );
                  })}
                  <div className={s.chipCol} aria-hidden>
                    <div className={s.stackGhost} />
                    <span className={s.chipVal}>…</span>
                    {/* "Forever" doesn't fit a seventh column at a readable size */}
                    <span className={s.chipSeason}>S7+</span>
                  </div>
                </div>
                <figcaption className="sr-only">
                  Points released per season: {seasons.map((x) => `season ${x.n} ${compact.format(x.budget)}`).join(", ")},
                  halving forever.
                </figcaption>
              </figure>
            </div>
          </div>

          <p className={s.wink}>SIMP Points are points. Nothing more, nothing less.</p>
        </article>
      </div>
    </section>
  );
}

/* ── lore: one strip of dates on Monad purple ─────────────────────── */
const YEARS = [
  { y: "1903", t: "A simp is a simpleton. We kept the name anyway." },
  { y: "1980s", t: "West Coast rap makes it a word for the soft-hearted." },
  { y: "2020", t: "“Ok simp.” Crypto Twitter picks up the word." },
  { y: "2025", t: "421 simps go live on Monad’s mainnet day. The word becomes a vow." },
];

export function Lore() {
  return (
    <section id="lore" className={`band-monad ${s.lore}`} aria-labelledby="lore-title">
      <div className={`shell ${s.loreGrid}`}>
        <div className={s.loreHead}>
          <h2 id="lore-title" className={`${s.sectionTitle} ${s.loreTitle}`}>
            Once an insult, now a vow
          </h2>
          <p className={s.loreLead}>
            A simp shows up every day for what they believe in, long before it is popular. The machine keeps score.
          </p>
        </div>
        <ol className={s.years}>
          {YEARS.map((x) => (
            <li key={x.y}>
              <span className={s.year}>{x.y}</span>
              <span className={s.yearText}>{x.t}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ── the collection: full-bleed wall on a lavender field ──────────── */
const PORTRAITS = [137, 1, 81, 300, 390, 421];
/** after the artwork update; #1 stays behind its curtain, so one of the founder-style five stands in */
const NEW_PORTRAITS = [137, 88, 81, 300, 390, 421];

/** `fresh`: the NFT contract shows the new artwork */
export function Portraits({ fresh }: { fresh: boolean }) {
  return (
    <section id="collection" className={`section band-lav on-light ${s.wallSection}`} aria-labelledby="nft-title">
      <div className={`shell ${s.wallHead}`}>
        <h2 id="nft-title" className={s.wallTitle}>
          421 simps, one collection
        </h2>
        <div className={s.wallSide}>
          <p className={s.wallLead}>Holding one gets you into two of the three point pools, the holders’ chat and the DAO.</p>
          <ul className={s.doors}>
            <li>
              <Link href="/join" className="link tap">
                Sign in and start earning
              </Link>
            </li>
            <li>
              <Link href="/dao" className="link tap">
                Visit the Simp DAO
              </Link>
            </li>
            <li>
              <a href={LINKS.opensea} target="_blank" rel="noreferrer" className="link tap">
                View the collection on OpenSea
              </a>
            </li>
          </ul>
        </div>
      </div>
      <ul className={s.wall}>
        {(fresh ? NEW_PORTRAITS : PORTRAITS).map((n) => (
          <li key={n} className={s.cell}>
            <div className={s.brass}>
              <div className={s.mat}>
                <Image
                  src={fresh ? paths(n, false).still : `/media/nft/simp-${n}.webp`}
                  alt={`Simp Cult #${n}`}
                  width={480}
                  height={480}
                  sizes="(min-width: 900px) 16vw, 33vw"
                />
              </div>
            </div>
            <span className="plate num">No. {n}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── closing: the way into the 3D casino (the last call itself lives in the footer) ── */
const ROOMS: readonly StopId[] = ["window", "tables", "screen", "office", "museum", "atm"];

export function Finale() {
  return (
    <section id="tour" className={s.tour} aria-labelledby="tour-title">
      {/* our own render of the room, without the team, the NFTs and the cards. Pre-encoded at its
          final size like the hero's poster, so a plain <img> */}
      <picture>
        <source media="(max-width: 699px)" type="image/avif" srcSet="/tour/floor-tall.avif" width={1000} height={710} />
        <source media="(max-width: 699px)" type="image/webp" srcSet="/tour/floor-tall.webp" width={1000} height={710} />
        <source type="image/avif" srcSet="/tour/floor-wide.avif" />
        <img
          src="/tour/floor-wide.webp"
          alt="The casino floor in 3D: Monanimals on a heart rug, the arena, a big screen, slot machines and a card table."
          width={2000}
          height={900}
          loading="lazy"
          decoding="async"
          className={s.tourPic}
        />
      </picture>
      <div className={`shell ${s.tourBody}`}>
        <div>
          <h2 id="tour-title" className={s.sectionTitle}>
            Walk the casino
          </h2>
          <p className={s.tourLead}>A 3D house to look around in, with the games, the crew at work, and a museum of Monad Cards.</p>
          <TourLink className={`btn btn-ghost ${s.tourGo}`}>Step inside</TourLink>
        </div>
        <ul className={s.tourRooms} aria-label="Start in one of the rooms">
          {STOPS.filter((q) => ROOMS.includes(q.id)).map((q) => (
            <li key={q.id}>
              <TourLink at={q.id} className={s.tourRoom}>
                {q.title}
              </TourLink>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
