"use client";
/**
 * The arena games' client surface: the stage (3D when WebGL is there, the flat view otherwise and
 * as the poster while the 3D chunk loads), the lineup with live odds, the stake, the play button,
 * the result, recent rounds and the fairness check. One component for all three games.
 */
import dynamic from "next/dynamic";
import Link from "next/link";
import { startTransition, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ARENA_GAMES, BET_STEPS, TARGET_RTP, type ArenaGameId } from "../config";
import { settle, type Lineup } from "../engine";
import type { ArenaRound } from "../types";
import { PayWithLabel } from "../../shared/PayWith";
import { RoundResult } from "../../shared/RoundResult";
import { useRouletteTier } from "@/games/roulette/ui/tier";
import { SimpEyes } from "@/components/brand/SimpEyes";
import { demoSnapshot } from "./demo";
import { FlatShow } from "./FlatShow";
import { LiveBanner } from "./LiveBanner";
import { arenaStage } from "./showStore";
import { fmt, useArenaGame } from "./useArenaGame";
import { cornerName, cornerOf } from "@/lib/rules/corners";
import s from "./arena.module.css";

const loadStage = () => import("./three/ArenaStage");
export const ArenaStage = dynamic(loadStage, { ssr: false });

const reduceQuery = "(prefers-reduced-motion: reduce)";
export function useReducedMotion(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(reduceQuery);
      m.addEventListener("change", cb);
      return () => m.removeEventListener("change", cb);
    },
    () => window.matchMedia(reduceQuery).matches,
    () => false,
  );
}

/** the 3D chunk loads after the page has loaded and gone idle */
export function useIdleGate(enabled: boolean): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled || open) return;
    const go = () => {
      void loadStage();
      startTransition(() => setOpen(true));
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    const schedule = () => (w.requestIdleCallback ? w.requestIdleCallback(go, { timeout: 1200 }) : window.setTimeout(go, 200));
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => window.removeEventListener("load", schedule);
  }, [enabled, open]);
  return open;
}

export const VERBS: Record<ArenaGameId, { pick: string; won: string; lost: string }> = {
  "chog-fight": { pick: "Pick a fighter", won: "Your fighter won.", lost: "Your fighter lost." },
  "moncock-fight": { pick: "Pick a fighter", won: "Your fighter won.", lost: "Your fighter lost." },
  "molandak-race": { pick: "Pick a runner", won: "Your runner won.", lost: "Your runner didn’t win." },
};

/** a contestant's fighting/running style: flavour only (it never touches the odds) */
const STYLES: Record<"fight" | "race", readonly string[]> = {
  fight: ["brawler", "counter-puncher", "technician", "power hitter", "pressure fighter", "slick mover"],
  race: ["front-runner", "stalker", "closer", "pace-setter", "rail hugger", "late kicker"],
};
const styleOf = (id: string, kind: "fight" | "race") => {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const list = STYLES[kind];
  return list[h % list.length];
};

/**
 * Details beyond the price, for the pick cards: the roster rating, today's form (how this
 * lineup's weight compares with the rating alone: the same numbers the odds come from) and,
 * from your own recent rounds, how often you've seen it win.
 */
export function details(game: ArenaGameId, lineup: Lineup, recent: ArenaRound[]) {
  const roster = ARENA_GAMES[game].roster;
  const rating = (id: string) => roster.find((c) => c.id === id)?.rating ?? 50;
  const sumRating = lineup.entrants.reduce((a, e) => a + rating(e.id), 0) || 1;
  return lineup.entrants.map((e) => {
    const r = rating(e.id);
    const ratio = e.weight / lineup.total / (r / sumRating);
    const form: "hot" | "steady" | "cold" = ratio > 1.06 ? "hot" : ratio < 0.94 ? "cold" : "steady";
    let seen = 0;
    let wins = 0;
    for (const x of recent) {
      if (!x.lineup.entrants.some((y) => y.id === e.id)) continue;
      seen++;
      if (x.lineup.entrants[x.winner]?.id === e.id) wins++;
    }
    return { rating: r, form, style: styleOf(e.id, ARENA_GAMES[game].kind), seen, wins };
  });
}

export const buzz = () => {
  try {
    navigator.vibrate?.(12);
  } catch {}
};

export function ArenaGame({ game }: { game: ArenaGameId }) {
  const cfg = ARENA_GAMES[game];
  const reduced = useReducedMotion();
  const tier = useRouletteTier();
  const g = useArenaGame(game, reduced);
  const demo = useSyncExternalStore(demoSnapshot.subscribe, demoSnapshot.get, demoSnapshot.server);
  const open3d = useIdleGate(!!tier);
  const ready3d = useSyncExternalStore(arenaStage.subscribe, () => arenaStage.ready, () => false);
  const [showFair, setShowFair] = useState(false);
  const stageEl = useRef<HTMLDivElement>(null);
  /** on a phone the stage is above the fold once you've scrolled to the cards: bring it back for the show */
  const playNow = () => {
    const el = stageEl.current;
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
    }
    void g.play();
  };
  const verbs = VERBS[game];
  const locked = g.phase !== "betting";
  const info = useMemo(() => (g.lineup ? details(game, g.lineup, g.recent) : null), [game, g.lineup, g.recent]);

  return (
    <div className={s.wrap}>
      <LiveBanner />
      <header className={s.head}>
        <div>
          <SimpEyes className={s.eyes} />
          <p className={s.kicker}>simp arena</p>
          <h1 className={s.title}>{cfg.name}</h1>
        </div>
        <div className={s.balance}>
          <PayWithLabel pay={g.pay} label={demo ? "demo · pretend points" : "points"} locked={g.phase === "showing"} />
          <strong>{g.balance === null ? "…" : fmt(g.balance)}</strong>
        </div>
      </header>

      <div className={s.stage} data-kind={cfg.kind} ref={stageEl}>
        <div className={s.poster} data-hidden={ready3d ? "1" : undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a still pre-encoded at its final size, like the home hero poster */}
          <img className={s.still} src={`/games/${game}/stage.webp`} alt="" width={1600} height={800} fetchPriority="high" decoding="async" data-dim={g.lineup ? "1" : undefined} />
          <FlatShow />
        </div>
        <button
          type="button"
          className={`btn btn-ghost btn-sm ${s.mute}`}
          onClick={g.toggleMute}
          aria-pressed={g.muted}
          aria-label={g.muted ? "turn sound on" : "mute sound"}
        >
          <SpeakerIcon muted={g.muted} />
        </button>
        {g.phase === "showing" ? (
          <button type="button" className={`btn btn-ghost btn-sm ${s.skip}`} onClick={g.skip}>
            Skip to the finish
          </button>
        ) : null}
        {tier && open3d && <ArenaStage game={game} quality={tier.quality} constrained={tier.constrained} reducedMotion={reduced} className={s.canvas} />}
      </div>

      {g.phase === "result" && g.last ? (
        <RoundResult
          unit={cfg.playUnit}
          net={g.last.win - g.last.stake}
          balance={g.purse?.balance ?? null}
          sp={g.last.sp ? { stake: g.last.stake, win: g.last.win, left: g.purse?.sPoints ?? 0 } : null}
          roundKey={g.last.roundId}
          againLabel={`Next ${cfg.playUnit} · ${fmt(g.stake)}`}
          onAgain={g.again}
          primary
          focusOnResult
          demo={demo}
          note={g.message}
        />
      ) : null}

      {g.status === "signedOut" ? (
        <div className={s.panel}>
          <p>Sign in with your wallet to play with your SIMP Points.</p>
          <Link href="/join" className="btn btn-primary">
            Sign in
          </Link>
        </div>
      ) : g.status === "error" ? (
        <div className={s.panel}>
          <p>{g.message ?? "the arena is closed right now. try again soon."}</p>
        </div>
      ) : (
        <div className={s.panel}>
          <div className={s.lineupHead}>
            <h2>{g.phase === "betting" ? verbs.pick : "the lineup"}</h2>
            <span className={s.hint}>odds are set before you bet · every pick returns {Math.round(TARGET_RTP * 1000) / 10}% (paid in whole points, rounded down)</span>
          </div>
          <div className={s.lineup} data-kind={cfg.kind} role="radiogroup" aria-label="Contestants">
            {(g.lineup?.entrants ?? []).map((e, i) => {
              const chance = g.lineup ? Math.round((e.weight / g.lineup.total) * 1000) / 10 : 0;
              const won = g.phase === "result" && g.last?.winner === i;
              const d = info?.[i];
              // v0.6: a fight's sides are RED (entrant 0) and BLUE (entrant 1), as in the live room and the 3D ring
              const corner = cfg.kind === "fight" ? cornerOf(i) : null;
              return (
                <button
                  key={e.id}
                  type="button"
                  role="radio"
                  aria-checked={g.pick === i}
                  className={s.entrant}
                  data-corner={corner ? i : undefined}
                  data-picked={g.pick === i ? "1" : undefined}
                  data-won={won ? "1" : undefined}
                  disabled={locked}
                  onClick={() => {
                    if (g.pick !== i) buzz();
                    g.setPick(i);
                  }}
                >
                  {corner ? <span className={s.cornerTag}>{corner.name}</span> : null}
                  <span className={s.swatch} style={{
                      // fighters share the mascot's fur and differ by their gear, so the gear colour leads
                      background:
                        cfg.kind === "fight"
                          ? `radial-gradient(circle at 35% 30%, #fff6, ${e.colors.accent} 38%, color-mix(in oklab, ${e.colors.accent} 55%, ${e.colors.body}) 80%)`
                          : `radial-gradient(circle at 35% 30%, ${e.colors.accent}, ${e.colors.body} 72%)`,
                    }} aria-hidden>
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
                      {d.seen > 0 ? <span>{`won ${d.wins} of ${d.seen} you saw`}</span> : null}
                    </span>
                  ) : null}
                  <span className={s.meter} style={{ ["--p" as string]: `${Math.min(100, chance)}%` }}>
                    <i aria-hidden />
                    {chance}%
                  </span>
                  {g.pick === i && !won ? (
                    <span className={s.pickBadge} aria-hidden>
                      ✓
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {g.phase === "result" ? null : (
            <div className={s.controls}>
              <div className={s.stakes} role="radiogroup" aria-label="Stake">
                {BET_STEPS.map((b) => (
                  <button key={b} type="button" role="radio" aria-checked={g.stake === b} className={s.stakeBtn} data-on={g.stake === b ? "1" : undefined} disabled={locked} onClick={() => g.setStake(b)}>
                    {fmt(b)}
                  </button>
                ))}
              </div>
              {g.phase === "showing" ? (
                <button type="button" className="btn btn-primary btn-lg" disabled>
                  {cfg.kind === "race" ? "they’re off…" : "fight on…"}
                </button>
              ) : (
                <button
                  type="button"
                  className={`btn btn-primary btn-lg ${s.betKey}`}
                  data-corner={cfg.kind === "fight" && g.pick >= 0 ? g.pick : undefined}
                  disabled={g.pick < 0 || !g.commit || (g.balance ?? 0) < g.stake}
                  onClick={playNow}
                >
                  {g.pick < 0 ? (cfg.kind === "fight" ? "pick red or blue" : verbs.pick) : `${cfg.playUnit}: ${fmt(g.stake)} on ${cornerName(g.pick, g.lineup?.entrants[g.pick]?.name ?? "", cfg.kind === "fight")}`}
                </button>
              )}
            </div>
          )}

          <p className={s.line} role="status" aria-live="polite">
            {g.phase === "result" && g.last
              ? g.last.win > 0
                ? `${verbs.won}. +${fmt(g.last.win)} points (×${g.last.multiplier.toFixed(2)}).`
                : `${verbs.lost}. ${g.last.lineup.entrants[g.last.winner]?.name} won.`
              : g.phase === "showing"
                ? "no more bets."
                : (g.message ?? (g.pick >= 0 && g.lineup ? `a win pays ${fmt(settle(g.lineup, g.pick, g.stake, g.pick).win)}.` : "pick who you back, then your stake."))}
          </p>

          <details className={s.fold} open={showFair} onToggle={(e) => setShowFair((e.target as HTMLDetailsElement).open)}>
            <summary>Fairness {g.verification === "ok" ? "· last round verified ✓" : g.verification === "fail" ? "· check failed" : ""}</summary>
            <dl className={s.fair}>
              <dt>next server seed hash</dt>
              <dd className={s.mono}>{g.commit?.hash ?? "…"}</dd>
              <dt>nonce</dt>
              <dd className={s.mono}>{g.commit?.nonce ?? "…"}</dd>
              <dt>your seed</dt>
              <dd>
                <input className={s.seed} value={g.seed} onChange={(e) => g.setSeed(e.target.value.trim())} disabled={locked} aria-label="Your client seed" spellCheck={false} />
              </dd>
              {g.last && (
                <>
                  <dt>last round</dt>
                  <dd className={s.mono}>
                    seed {g.last.serverSeed} · nonce {g.last.nonce} · client {g.last.clientSeed}
                  </dd>
                </>
              )}
            </dl>
            <p className={s.small}>
              The lineup and odds come from the hash above, so they can&rsquo;t change after you see them. Your seed and the revealed server seed decide the winner; this page re-checks every round
              in your browser.
            </p>
          </details>

          {g.recent.length > 0 && (
            <details className={s.fold}>
              <summary>Your last {g.recent.length} {cfg.playUnit}s</summary>
              <ul className={s.recent}>
                {g.recent.map((r) => (
                  <li key={r.roundId} data-won={r.win > 0 ? "1" : undefined}>
                    <span>{r.lineup.entrants[r.pick]?.name}</span>
                    <span>{fmt(r.stake)}</span>
                    <span>{r.win > 0 ? `+${fmt(r.win)}` : `−${fmt(r.stake)}`}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

export function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" />
      {muted ? (
        <path d="M16 9.5l5 5M21 9.5l-5 5" />
      ) : (
        <>
          <path d="M15.5 9a4 4 0 0 1 0 6" />
          <path d="M18 6.5a7.5 7.5 0 0 1 0 11" />
        </>
      )}
    </svg>
  );
}
