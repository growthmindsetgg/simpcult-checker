"use client";
/**
 * The live arena: three live games, each with a shared round every 5 minutes, staggered so one
 * show is on while the other two take bets. A strip of the three games on top (pure clock maths:
 * what's live, what closes when); below it, one game's room: the stage, the lineup, the bets and
 * who's betting, from the server (useLiveArena). Following the action (the default) puts each
 * show on stage as its bell rings; picking a game stays on it.
 */
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ARENA_GAMES, BET_STEPS, TARGET_RTP } from "../config";
import { useRouletteTier } from "@/games/roulette/ui/tier";
import { demoSnapshot } from "./demo";
import { FlatShow } from "./FlatShow";
import { arenaStage } from "./showStore";
import { fmt } from "./useArenaGame";
import { useLiveArena } from "./useLiveArena";
import { ArenaStage, SpeakerIcon, VERBS, buzz, details, useIdleGate, useReducedMotion } from "./ArenaGame";
import { mmss } from "./LiveBanner";
import { FormGuidePanel, cardLine, conditionText, useFormGuide } from "./FormGuide";
import fg from "./form.module.css";
import { LIVE, LIVE_GAMES, isLiveGame, onStage, phaseAt, roundsAt, upcomingLocks, type LiveGame } from "../live/schedule";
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
  const [now, setNow] = useState(0);
  /** null: follow the action (whichever show is on); else the game the viewer picked */
  const [chosen, setChosen] = useState<LiveGame | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = window.setInterval(tick, 1000);
    // a link to one game (/games/live?game=moncock-fight) opens on it
    const q = new URLSearchParams(window.location.search).get("game");
    void Promise.resolve().then(() => {
      if (isLiveGame(q)) setChosen(q);
      tick();
    });
    return () => window.clearInterval(id);
  }, []);
  const game = chosen ?? (now ? onStage(now) : null);
  /** set by "bet on X now": that room scrolls its picks into view once its lineup is in */
  const [focus, setFocus] = useState<LiveGame | null>(null);
  const pick = (g: LiveGame | null, focusPicks = false) => {
    setFocus(focusPicks ? g : null);
    setChosen(g);
    // the address follows the pick (a reload or a shared link opens the same game); ?demo=1 stays
    const q = new URLSearchParams(window.location.search);
    if (g) q.set("game", g);
    else q.delete("game");
    const qs = q.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
  };
  return (
    <div className={s.wrap}>
      <LiveTabs now={now} game={game} follow={chosen === null} onPick={(g) => pick(g)} onFollow={() => pick(null)} />
      {game ? <LiveRoom key={game} game={game} onPick={(g) => pick(g, true)} focusPicks={focus === game} onFocused={() => setFocus(null)} /> : <div className={s.stage} aria-busy="true" />}
    </div>
  );
}

/** the three live games at a glance: which is on, which close when; a tap opens one */
function LiveTabs({ now, game, follow, onPick, onFollow }: { now: number; game: LiveGame | null; follow: boolean; onPick: (g: LiveGame) => void; onFollow: () => void }) {
  const rounds = now ? roundsAt(now) : [];
  return (
    <nav className={s.liveTabs} aria-label="Live games">
      <button type="button" className={s.followBtn} aria-pressed={follow} onClick={onFollow} title="Put each show on stage as it starts">
        <span className={s.liveDot} aria-hidden /> {follow ? "following the action" : "follow the action"}
      </button>
      <div className={s.tabRow} role="tablist">
        {LIVE_GAMES.map((g) => {
          const r = rounds.find((x) => x.game === g);
          const ph = r ? phaseAt(r, now) : "betting";
          const label = !r ? "…" : ph === "showing" ? "live now" : ph === "betting" ? `bets close in ${mmss(r.lockAt - now)}` : `next round opens in ${mmss(r.closeAt - now)}`;
          return (
            <button key={g} type="button" role="tab" aria-selected={game === g} className={s.tab} data-phase={ph} onClick={() => onPick(g)}>
              <span className={s.tabName}>{ARENA_GAMES[g].name}</span>
              <span className={s.tabState}>
                {ph === "showing" ? <span className={s.liveDot} aria-hidden /> : null}
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

function LiveRoom({ game, onPick, focusPicks, onFocused }: { game: LiveGame; onPick: (g: LiveGame) => void; focusPicks: boolean; onFocused: () => void }) {
  const reduced = useReducedMotion();
  const tier = useRouletteTier();
  const g = useLiveArena(game);
  const demo = useSyncExternalStore(demoSnapshot.subscribe, demoSnapshot.get, demoSnapshot.server);
  const open3d = useIdleGate(!!tier);
  const ready3d = useSyncExternalStore(arenaStage.subscribe, () => arenaStage.ready, () => false);
  const stageEl = useRef<HTMLDivElement>(null);
  const betEl = useRef<HTMLDivElement>(null);

  const cfg = ARENA_GAMES[game];
  const verbs = VERBS[game];
  const lineup = g.pub?.lineup ?? null;
  const info = useMemo(() => (lineup ? details(game, lineup, []) : null), [game, lineup]);
  // the form guide: fetched for every round (one CDN-shared request, no storage), shown in full on demand
  const form = useFormGuide(game, g.slot?.slot ?? null);
  // arrived from "bet on X now": once the lineup is in, bring its picks into view
  const haveLineup = !!lineup;
  useEffect(() => {
    if (!haveLineup || !focusPicks) return;
    betEl.current?.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    onFocused();
  }, [haveLineup, focusPicks, onFocused, reduced]);
  const [showForm, setShowForm] = useState(false);
  const closesIn = g.slot ? g.slot.lockAt - g.now : 0;
  const canBet = g.phase === "betting" && closesIn > 3_000 && !g.myBet && g.signedIn === true;
  const winner = g.phase === "result" && g.reveal ? g.reveal.winner : -1;
  const myResult = g.phase === "result" && g.myBet && (g.myBet.status === "settled" || g.myBet.status === "refunded") ? g.myBet : null;

  // another game still taking bets (with time to pick), closing soonest: one tap away while this one runs
  const elsewhere = g.now
    ? roundsAt(g.now)
        .filter((r) => r.game !== game && g.now < r.lockAt - LIVE.clientGraceMs - 10_000)
        .sort((a, b) => a.lockAt - b.lockAt)[0]
    : undefined;
  // the next show on stage (any game), for the line under a finished round
  const next = g.now ? upcomingLocks(g.now, 1)[0] : null;
  const status = !g.slot
    ? "tuning in…"
    : g.phase === "betting"
      ? `bets close in ${mmss(closesIn)}`
      : g.phase === "showing"
        ? "live now · bets are closed"
        : next
          ? `over · next on stage: ${ARENA_GAMES[next.game].name} in ${mmss(next.lockAt - g.now)}`
          : "over";

  return (
    <>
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
        <div className={s.poster} data-hidden={ready3d ? "1" : undefined} aria-hidden={ready3d || undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a still pre-encoded at its final size */}
          <img className={s.still} src={`/games/${game}/stage.webp`} alt="" width={1600} height={800} fetchPriority="high" decoding="async" data-dim={lineup ? "1" : undefined} />
          <FlatShow />
        </div>
        <button type="button" className={`btn btn-ghost btn-sm ${s.mute}`} onClick={g.toggleMute} aria-pressed={g.muted} aria-label={g.muted ? "turn sound on" : "mute sound"}>
          <SpeakerIcon muted={g.muted} />
        </button>
        {tier && open3d && g.slot && <ArenaStage game={game} quality={tier.quality} constrained={tier.constrained} reducedMotion={reduced} className={s.canvas} />}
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
        <div className={s.panel} ref={betEl} style={{ scrollMarginTop: 84 }}>
          <div className={s.lineupHead}>
            <h2>{g.phase === "betting" ? verbs.pick : "the lineup"}</h2>
            <button type="button" className={fg.toggle} aria-expanded={showForm} aria-controls="form-guide" onClick={() => setShowForm((v) => !v)}>
              {showForm ? "hide the form guide" : cfg.kind === "fight" ? "form guide · tale of the tape" : "form guide · full form table"}
            </button>
            <span className={s.hint}>everyone bets on this same {cfg.playUnit} · odds fixed before betting · every pick returns {Math.round(TARGET_RTP * 1000) / 10}%</span>
          </div>
          <div className={s.lineup} data-kind={cfg.kind} role="radiogroup" aria-label="Contestants">
            {(lineup?.entrants ?? []).map((e, i) => {
              const chance = lineup ? Math.round((e.weight / lineup.total) * 1000) / 10 : 0;
              const d = info?.[i];
              const backers = g.bettors.list.filter((b) => b.pick === i).length;
              const fl = cardLine(form.guide?.entries.find((x) => x.id === e.id), cfg.kind === "race");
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
                      <span className={s.form} data-form={e.weight / (d.rating * 10) >= 1.05 ? "hot" : e.weight / (d.rating * 10) <= 0.95 ? "cold" : "steady"}>
                        {conditionText(e.weight / (d.rating * 10))}
                      </span>
                      {fl ? <span>{fl.rec}</span> : null}
                      {fl ? (
                        <span className={fg.cardRest} data-rest={fl.state}>
                          {fl.rest}
                        </span>
                      ) : null}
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
          {showForm && lineup ? (
            <div id="form-guide">
              <FormGuidePanel guide={form.guide} failed={form.failed} retry={form.retry} lineup={lineup} kind={cfg.kind} />
            </div>
          ) : null}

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
            <p className={s.line}>
              no more bets on this one. the next {cfg.name} opens in {g.slot ? mmss(g.slot.closeAt - g.now) : "…"}.{" "}
              {elsewhere ? (
                <button type="button" className={s.jump} onClick={() => onPick(elsewhere.game)}>
                  bet on {ARENA_GAMES[elsewhere.game].name} now · closes in {mmss(elsewhere.lockAt - g.now)} →
                </button>
              ) : null}
            </p>
          )}
          {g.message ? <p className={s.line}>{g.message}</p> : g.phase === "betting" && g.pick >= 0 && lineup && !g.myBet ? <p className={s.line}>a win pays {fmt(Math.floor(g.stake * lineup.entrants[g.pick].multiplier))}.</p> : null}

          <details className={s.fold}>
            <summary>Fairness {g.verification === "ok" ? "· this round verified ✓" : g.verification === "fail" ? "· check failed" : ""}</summary>
            <dl className={s.fair}>
              <dt>server seed hash (fixed when the round opened)</dt>
              <dd className={s.mono}>{g.pub?.serverSeedHash ?? "…"}</dd>
              <dt>client seed · nonce</dt>
              <dd className={s.mono}>{g.reveal ? `${g.reveal.clientSeed} · ${g.reveal.nonce}` : g.slot ? `live-${g.slot.game}-${g.slot.slot} · ${g.slot.slot}` : "…"}</dd>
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
              {g.bettors.real + g.bettors.bots} {g.bettors.real + g.bettors.bots === 1 ? "player" : "players"} betting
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
                {(g.now ? upcomingLocks(g.now, 4) : g.pub.upcoming).map((u) => (
                  <li key={`${u.game}-${u.slot}`}>
                    <span>{ARENA_GAMES[u.game].name}</span>
                    <span title={clockTime(u.lockAt)}>starts in {mmss(u.lockAt - g.now)}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {g.pub?.previous ? (
            <p className={s.small}>
              last {cfg.name}: {g.pub.previous.lineup.entrants[g.pub.previous.winner]?.name} won.
            </p>
          ) : null}
        </aside>
      </div>
    </>
  );
}
