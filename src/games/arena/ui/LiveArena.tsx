"use client";
/**
 * The live arena: one shared round for everyone, cycling Chog Fight → Molandak Derby → Moncock
 * Fight every 5 minutes. Same stage, flat view and sound as the solo tables; the bets, the clock
 * and the result come from the server (useLiveArena).
 */
import Link from "next/link";
import { useMemo, useRef, useSyncExternalStore } from "react";
import { ARENA_GAMES, BET_STEPS, TARGET_RTP } from "../config";
import { useRouletteTier } from "@/games/roulette/ui/tier";
import { demoSnapshot } from "./demo";
import { FlatShow } from "./FlatShow";
import { arenaStage } from "./showStore";
import { fmt } from "./useArenaGame";
import { useLiveArena } from "./useLiveArena";
import { ArenaStage, SpeakerIcon, VERBS, buzz, details, useIdleGate, useReducedMotion } from "./ArenaGame";
import { mmss } from "./LiveBanner";
import s from "./arena.module.css";

const initials = (name: string) => (name.startsWith("0x") ? name.slice(2, 4) : name.slice(0, 2)).toUpperCase();
/** a stable colour per name, for the little avatars */
const hueOf = (name: string) => {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h % 360;
};
const clockTime = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export function LiveArena() {
  const reduced = useReducedMotion();
  const tier = useRouletteTier();
  const g = useLiveArena();
  const demo = useSyncExternalStore(demoSnapshot.subscribe, demoSnapshot.get, demoSnapshot.server);
  const open3d = useIdleGate(!!tier);
  const ready3d = useSyncExternalStore(arenaStage.subscribe, () => arenaStage.ready, () => false);
  const stageEl = useRef<HTMLDivElement>(null);

  const game = g.slot?.game ?? "chog-fight";
  const cfg = ARENA_GAMES[game];
  const verbs = VERBS[game];
  const lineup = g.pub?.lineup ?? null;
  const info = useMemo(() => (lineup ? details(game, lineup, []) : null), [game, lineup]);
  const closesIn = g.slot ? g.slot.lockAt - g.now : 0;
  const canBet = g.phase === "betting" && closesIn > 3_000 && !g.myBet && g.signedIn === true;
  const winner = g.phase === "result" && g.reveal ? g.reveal.winner : -1;
  const myResult = g.phase === "result" && g.myBet && (g.myBet.status === "settled" || g.myBet.status === "refunded") ? g.myBet : null;

  const status = !g.slot
    ? "tuning in…"
    : g.phase === "betting"
      ? `bets close in ${mmss(closesIn)}`
      : g.phase === "showing"
        ? "live now · bets are closed"
        : `next: ${ARENA_GAMES[g.pub!.upcoming[0].game].name} in ${mmss(g.slot.closeAt - g.now)}`;

  return (
    <div className={s.wrap}>
      <header className={s.head}>
        <div>
          <p className={s.kicker}>
            <span className={s.liveDot} aria-hidden /> simp arena · live
          </p>
          <h1 className={s.title}>{g.slot ? cfg.name : "Live arena"}</h1>
        </div>
        <div className={s.balance}>
          <span>{demo ? "demo · pretend points" : "points"}</span>
          <strong>{g.mine ? fmt(g.mine.balance) : g.signedIn === false ? "—" : "…"}</strong>
        </div>
      </header>

      <div className={s.liveBar} role="status" aria-live="polite">
        <strong>{status}</strong>
        <span>
          {g.bettors.real + g.bettors.bots} betting{g.bettors.bots ? ` · ${g.bettors.bots} of them bots` : ""}
        </span>
      </div>

      <div className={s.stage} data-kind={cfg.kind} ref={stageEl}>
        <div className={s.poster} data-hidden={ready3d ? "1" : undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a still pre-encoded at its final size */}
          <img className={s.still} src={`/games/${game}/stage.webp`} alt="" width={1600} height={800} fetchPriority="high" decoding="async" data-dim={lineup ? "1" : undefined} />
          <FlatShow />
        </div>
        <button type="button" className={`btn btn-ghost btn-sm ${s.mute}`} onClick={g.toggleMute} aria-pressed={g.muted} aria-label={g.muted ? "turn sound on" : "mute sound"}>
          <SpeakerIcon muted={g.muted} />
        </button>
        {tier && open3d && g.slot && <ArenaStage key={game} game={game} quality={tier.quality} constrained={tier.constrained} reducedMotion={reduced} className={s.canvas} />}
      </div>

      {g.phase === "result" && g.reveal && lineup ? (
        <div className={s.liveResult} data-won={myResult && (myResult.win ?? 0) > 0 ? "1" : undefined}>
          <p>
            <strong>{lineup.entrants[g.reveal.winner]?.name}</strong> {cfg.kind === "race" ? "crossed first" : "took it"}.
          </p>
          {myResult ? (
            <p>
              {myResult.status === "refunded"
                ? `your ${fmt(myResult.stake)} came back (round re-check).`
                : (myResult.win ?? 0) > 0
                  ? `${verbs.won}: +${fmt(myResult.win!)} points.`
                  : `${verbs.lost}: −${fmt(myResult.stake)}.`}
            </p>
          ) : g.myBet ? (
            <p>settling your bet…</p>
          ) : null}
          {g.pub?.results && g.pub.results.some((p) => p.win > 0) ? (
            <ul className={s.payouts}>
              {g.pub.results
                .filter((p) => p.win > 0)
                .slice(0, 5)
                .map((p, i) => (
                  <li key={`${p.name}-${i}`}>
                    <span>
                      {p.name}
                      {p.bot ? <em className={s.botTag}>bot</em> : null}
                    </span>
                    <span>+{fmt(p.win)}</span>
                  </li>
                ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      <div className={s.livePanels}>
        <div className={s.panel}>
          <div className={s.lineupHead}>
            <h2>{g.phase === "betting" ? verbs.pick : "the lineup"}</h2>
            <span className={s.hint}>everyone bets on this same {cfg.playUnit} · odds fixed before betting · every pick returns {Math.round(TARGET_RTP * 1000) / 10}%</span>
          </div>
          <div className={s.lineup} data-kind={cfg.kind} role="radiogroup" aria-label="Contestants">
            {(lineup?.entrants ?? []).map((e, i) => {
              const chance = lineup ? Math.round((e.weight / lineup.total) * 1000) / 10 : 0;
              const d = info?.[i];
              const backers = g.bettors.list.filter((b) => b.pick === i).length;
              return (
                <button
                  key={e.id}
                  type="button"
                  role="radio"
                  aria-checked={g.pick === i}
                  className={s.entrant}
                  data-picked={g.pick === i ? "1" : undefined}
                  data-won={winner === i ? "1" : undefined}
                  disabled={!canBet}
                  onClick={() => {
                    if (g.pick !== i) buzz();
                    g.setPick(i);
                  }}
                >
                  <span
                    className={s.swatch}
                    style={{
                      background:
                        cfg.kind === "fight"
                          ? `radial-gradient(circle at 35% 30%, #fff6, ${e.colors.accent} 38%, color-mix(in oklab, ${e.colors.accent} 55%, ${e.colors.body}) 80%)`
                          : `radial-gradient(circle at 35% 30%, ${e.colors.accent}, ${e.colors.body} 72%)`,
                    }}
                    aria-hidden
                  >
                    {cfg.kind === "race" ? <span className={s.laneNo}>{i + 1}</span> : null}
                  </span>
                  <span className={s.entrantName}>{e.name}</span>
                  <span className={s.odds}>×{e.multiplier.toFixed(2)}</span>
                  {d ? (
                    <span className={s.meta}>
                      <span>rating {d.rating}</span>
                      <span className={s.form} data-form={d.form}>
                        {d.form === "hot" ? "▲ hot form" : d.form === "cold" ? "▼ off form" : "steady"}
                      </span>
                      <span>{d.style}</span>
                      {backers ? <span>{`${backers} backing`}</span> : null}
                    </span>
                  ) : null}
                  <span className={s.meter} style={{ ["--p" as string]: `${Math.min(100, chance)}%` }}>
                    <i aria-hidden />
                    {chance}%
                  </span>
                  {g.pick === i && winner !== i ? (
                    <span className={s.pickBadge} aria-hidden>
                      ✓
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {g.signedIn === false ? (
            <div className={s.controls}>
              <p className={s.line}>Watch along, or sign in with your wallet to bet your SIMP Points.</p>
              <Link href="/join" className="btn btn-primary btn-lg">
                Sign in to bet
              </Link>
            </div>
          ) : g.myBet ? (
            <p className={s.line}>
              your bet: {fmt(g.myBet.stake)} on {lineup?.entrants[g.myBet.pick]?.name}
              {g.myBet.status === "placing" ? " · confirming…" : " ✓"}
            </p>
          ) : g.phase === "betting" ? (
            <div className={s.controls}>
              <div className={s.stakes} role="radiogroup" aria-label="Stake">
                {BET_STEPS.map((b) => (
                  <button key={b} type="button" role="radio" aria-checked={g.stake === b} className={s.stakeBtn} data-on={g.stake === b ? "1" : undefined} disabled={!canBet} onClick={() => g.setStake(b)}>
                    {fmt(b)}
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn-primary btn-lg" disabled={!canBet || g.pick < 0 || g.placing || (g.mine?.balance ?? 0) < g.stake} onClick={() => void g.bet()}>
                {g.placing ? "placing…" : g.pick < 0 ? verbs.pick : `bet ${fmt(g.stake)} on ${lineup?.entrants[g.pick]?.name ?? ""}`}
              </button>
            </div>
          ) : (
            <p className={s.line}>no more bets on this one. the next round opens in {g.slot ? mmss(g.slot.closeAt - g.now) : "…"}.</p>
          )}
          {g.message ? <p className={s.line}>{g.message}</p> : g.phase === "betting" && g.pick >= 0 && lineup && !g.myBet ? <p className={s.line}>a win pays {fmt(Math.floor(g.stake * lineup.entrants[g.pick].multiplier))}.</p> : null}

          <details className={s.fold}>
            <summary>Fairness {g.verification === "ok" ? "· this round verified ✓" : g.verification === "fail" ? "· check failed" : ""}</summary>
            <dl className={s.fair}>
              <dt>server seed hash (fixed when the round opened)</dt>
              <dd className={s.mono}>{g.pub?.serverSeedHash ?? "…"}</dd>
              <dt>client seed · nonce</dt>
              <dd className={s.mono}>{g.slot ? `live-${g.slot.slot} · ${g.slot.slot}` : "…"}</dd>
              <dt>server seed</dt>
              <dd className={s.mono}>{g.reveal?.serverSeed ?? "revealed when betting closes"}</dd>
            </dl>
            <p className={s.small}>
              Everyone watches the same round. Its lineup and odds come from the hash above, published before the first bet; the seed is revealed when betting closes and this page re-checks
              the winner in your browser.
            </p>
          </details>
        </div>

        <aside className={s.panel} aria-label="Who's betting">
          <div className={s.lineupHead}>
            <h2>
              {g.bettors.real + g.bettors.bots} players betting
            </h2>
            <span className={s.hint}>bots are marked; they bet pretend points and never touch yours</span>
          </div>
          {g.bettors.list.length === 0 ? (
            <p className={s.small}>nobody yet. be first.</p>
          ) : (
            <ul className={s.bettors}>
              {g.bettors.list.slice(0, 10).map((b, i) => (
                <li key={`${b.name}-${b.at}-${i}`} className={s.bettor}>
                  <span className={s.avatar} style={{ ["--h" as string]: hueOf(b.name) }} aria-hidden>
                    {b.bot ? "🤖" : initials(b.name)}
                  </span>
                  <span className={s.bettorName}>
                    {b.name}
                    {b.bot ? <em className={s.botTag}>bot</em> : null}
                  </span>
                  <span>
                    {fmt(b.stake)} on {lineup?.entrants[b.pick]?.name}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {g.pub ? (
            <>
              <h3 className={s.subhead}>coming up</h3>
              <ul className={s.upcoming}>
                {g.pub.upcoming.map((u) => (
                  <li key={u.slot}>
                    <span>{ARENA_GAMES[u.game].name}</span>
                    <span>{clockTime(u.openAt)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {g.pub?.previous ? (
            <p className={s.small}>
              last round: {g.pub.previous.lineup.entrants[g.pub.previous.winner]?.name} won the {ARENA_GAMES[g.pub.previous.slot.game].name.toLowerCase()}.
            </p>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
