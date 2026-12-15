"use client";
/**
 * The arena games' client surface: the stage (3D when WebGL is there, the flat view otherwise and
 * as the poster while the 3D chunk loads), the lineup with live odds, the stake, the play button,
 * the result, recent rounds and the fairness check. One component for all three games.
 */
import dynamic from "next/dynamic";
import Link from "next/link";
import { startTransition, useEffect, useState, useSyncExternalStore } from "react";
import { ARENA_GAMES, BET_STEPS, TARGET_RTP, type ArenaGameId } from "../config";
import { useRouletteTier } from "@/games/roulette/ui/tier";
import { demoSnapshot } from "./demo";
import { FlatShow } from "./FlatShow";
import { arenaStage } from "./showStore";
import { fmt, useArenaGame } from "./useArenaGame";
import s from "./arena.module.css";

const loadStage = () => import("./three/ArenaStage");
const ArenaStage = dynamic(loadStage, { ssr: false });

const reduceQuery = "(prefers-reduced-motion: reduce)";
function useReducedMotion(): boolean {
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
function useIdleGate(enabled: boolean): boolean {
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

const VERBS: Record<ArenaGameId, { pick: string; won: string; lost: string }> = {
  "chog-fight": { pick: "back a fighter", won: "your chog took it", lost: "your chog hit the mat" },
  "moncock-fight": { pick: "back a fighter", won: "your bird took it", lost: "your bird hit the dirt" },
  "molandak-race": { pick: "back a racer", won: "your racer crossed first", lost: "not this race" },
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
  const verbs = VERBS[game];
  const locked = g.phase !== "betting";

  return (
    <div className={s.wrap}>
      <header className={s.head}>
        <div>
          <p className={s.kicker}>simp arena</p>
          <h1 className={s.title}>{cfg.name}</h1>
        </div>
        <div className={s.balance}>
          <span>{demo ? "demo · pretend points" : "points"}</span>
          <strong>{g.balance === null ? "…" : fmt(g.balance)}</strong>
        </div>
      </header>

      <div className={s.stage} data-kind={cfg.kind}>
        <div className={s.poster} data-hidden={ready3d ? "1" : undefined}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a still pre-encoded at its final size, like the home hero poster */}
          <img className={s.still} src={`/games/${game}/stage.webp`} alt="" width={1600} height={800} fetchPriority="high" decoding="async" data-dim={g.lineup ? "1" : undefined} />
          <FlatShow />
        </div>
        {tier && open3d && <ArenaStage game={game} quality={tier.quality} constrained={tier.constrained} reducedMotion={reduced} className={s.canvas} />}
      </div>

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
            <span className={s.hint}>odds are set before you bet · every pick returns {Math.round(TARGET_RTP * 1000) / 10}%</span>
          </div>
          <div className={s.lineup} data-kind={cfg.kind} role="radiogroup" aria-label="Contestants">
            {(g.lineup?.entrants ?? []).map((e, i) => {
              const chance = g.lineup ? Math.round((e.weight / g.lineup.total) * 1000) / 10 : 0;
              const won = g.phase === "result" && g.last?.winner === i;
              return (
                <button
                  key={e.id}
                  type="button"
                  role="radio"
                  aria-checked={g.pick === i}
                  className={s.entrant}
                  data-picked={g.pick === i ? "1" : undefined}
                  data-won={won ? "1" : undefined}
                  disabled={locked}
                  onClick={() => g.setPick(i)}
                >
                  <span className={s.swatch} style={{ background: `radial-gradient(circle at 35% 30%, ${e.colors.accent}, ${e.colors.body} 72%)` }} aria-hidden>
                    {cfg.kind === "race" ? <span className={s.laneNo}>{i + 1}</span> : null}
                  </span>
                  <span className={s.entrantName}>{e.name}</span>
                  <span className={s.odds}>×{e.multiplier.toFixed(2)}</span>
                  <span className={s.chance}>{chance}% to win</span>
                </button>
              );
            })}
          </div>

          <div className={s.controls}>
            <div className={s.stakes} role="radiogroup" aria-label="Stake">
              {BET_STEPS.map((b) => (
                <button key={b} type="button" role="radio" aria-checked={g.stake === b} className={s.stakeBtn} data-on={g.stake === b ? "1" : undefined} disabled={locked} onClick={() => g.setStake(b)}>
                  {fmt(b)}
                </button>
              ))}
            </div>
            {g.phase === "result" ? (
              <button type="button" className="btn btn-primary btn-lg" onClick={g.again}>
                Next {cfg.playUnit}
              </button>
            ) : (
              <button type="button" className="btn btn-primary btn-lg" disabled={locked || g.pick < 0 || !g.commit || (g.balance ?? 0) < g.stake} onClick={() => void g.play()}>
                {g.phase === "showing" ? "…" : g.pick < 0 ? verbs.pick : `${cfg.playUnit}: ${fmt(g.stake)} on ${g.lineup?.entrants[g.pick]?.name ?? ""}`}
              </button>
            )}
          </div>

          <p className={s.line} role="status" aria-live="polite">
            {g.phase === "result" && g.last
              ? g.last.win > 0
                ? `${verbs.won}. +${fmt(g.last.win)} points (×${g.last.multiplier.toFixed(2)}).`
                : `${verbs.lost}. ${g.last.lineup.entrants[g.last.winner]?.name} won.`
              : g.phase === "showing"
                ? "no more bets."
                : (g.message ?? (g.pick >= 0 && g.lineup ? `a win pays ${fmt(Math.floor(g.stake * g.lineup.entrants[g.pick].multiplier))}.` : "pick who you back, then your stake."))}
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
