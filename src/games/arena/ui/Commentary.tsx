"use client";

/**
 * The commentary ticker under the stage, broadcast style: the line on air now, with the one or two
 * before it fading above, and the commentator's voice (speech.ts) saying each line as it lands.
 * Chog Fight and Molandak Derby only: for any other game it renders nothing.
 *
 * It reads the show off `arenaShow` on its own animation frame (like the scenes do) and only
 * touches React state when the line on air changes. The lines themselves are a pure function of
 * the round (commentary/), computed once per round and pick, so every viewer hears the same call.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ArenaGameId } from "../config";
import { COMMENTARY, callIndexAt, callsFor, hasCommentary, walkoutCalls, type Call } from "../commentary";
import { arenaShow } from "./showStore";
import { showDuration } from "./timeline";
import { ENTRANCE } from "./three/chog/entrance";
import { LENGTH_M, S_END, S_START } from "./three/molandak/layout";
import { MAX_LATE_MS, canSpeak, hasVoice, isVoiceOn, liveFor, onVoiceChange, say, setVoiceOn, speechSupported, stop } from "./speech";
import s from "./commentary.module.css";

/** the Derby oval in lengths, so the call's gaps match the HUD board and the winner card */
const LENGTHS_PER_RACE = (S_END - S_START) / LENGTH_M;
/**
 * Frames this far apart (real ms) mean a hidden tab or a long stall: whatever was being said is
 * stale, so it stops. A shorter stall (the 3D scene compiling) needs nothing: a line more than
 * MAX_LATE_MS late is never said anyway.
 */
const GAP_MS = 3000;
/** the walk-out call stays on screen this long past the bell while the round's reveal is on its way */
const WALK_TAIL_MS = 4000;

type Shown = { round: string; lines: { id: number; text: string; big: boolean; kind: Call["kind"] }[] };
const EMPTY: Shown = { round: "", lines: [] };

export function Commentary({ game }: { game: ArenaGameId }) {
  if (!hasCommentary(game)) return null;
  return <Ticker game={game} />;
}

function Ticker({ game }: { game: ArenaGameId }) {
  const [shown, setShown] = useState<Shown>(EMPTY);
  const voice = useSyncExternalStore(
    onVoiceChange,
    () => (speechSupported() && hasVoice() ? (isVoiceOn() ? "on" : "off") : "none"),
    () => "none",
  );
  // what's on screen, for the frame loop (written only by its own `show`)
  const shownRef = useRef(EMPTY);

  useEffect(() => {
    const kind = game === "chog-fight" ? "fight" : "race";
    let raf = 0;
    let cache: { script: unknown; pick: number; picks: string; lineup: unknown; speed: number; calls: Call[]; end: number } | null = null;
    /** Chog Fight's ring-walk call (commentary/walkout.ts), for the lineup and picks it was made for */
    let walk: { lineup: unknown; picks: string; calls: Call[] } | null = null;
    let roundKey = "";
    let lastIdx = -1;
    let lastMs = -1;
    let lastNow = 0;
    let lastSkipped = 0;
    // the show ms of the last line handed to the voice: a line is said once, even if the calls are
    // rebuilt mid-show (the pick changed)
    let saidAt = -Infinity;
    // this round is no longer being watched live: a skip, a jump, a fast (reduced-motion) show
    let quiet = false;

    const show = (next: Shown) => {
      const cur = shownRef.current;
      if (cur.round === next.round && cur.lines.length === next.lines.length && cur.lines.every((l, i) => l.id === next.lines[i].id)) return;
      shownRef.current = next;
      setShown(next);
    };

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const st = arenaShow.get();
      const r = st.round;
      const ours = st.game === game;
      // the PA's babble stays out of the way while a real voice could speak this game's show
      liveFor(ours && canSpeak() && !(r && (quiet || r.speed !== 1)) ? game : null);
      // Chog Fight before the bell: the ring walks (three/chog/entrance.ts), called on the entrance's
      // own clock (0 = the house lights going down, ENTRANCE.windowMs = the bell)
      if (ours && !r && kind === "fight" && st.lineup && st.closesAt != null) {
        const now = performance.now();
        const wms = ENTRANCE.windowMs - (st.closesAt - now);
        if (wms >= 0 && wms < ENTRANCE.windowMs + WALK_TAIL_MS) {
          // closesAt is anchored once a round (useLiveArena), so it keys the walk-out
          const key = `walk:${Math.round(st.closesAt)}`;
          const picks = (st.picks ?? []).join(",");
          if (key !== roundKey) {
            roundKey = key;
            lastIdx = -1;
            saidAt = -Infinity;
            quiet = false;
            stop();
          } else if (lastNow > 0 && now - lastNow > GAP_MS) stop();
          lastNow = now;
          if (!walk || walk.lineup !== st.lineup || walk.picks !== picks) {
            walk = { lineup: st.lineup, picks, calls: walkoutCalls(st.lineup, { picks: st.picks }) };
            lastIdx = -1;
          }
          const idx = callIndexAt(walk.calls, wms);
          if (idx === lastIdx) return;
          lastIdx = idx;
          if (idx < 0) {
            show({ round: key, lines: [] });
            return;
          }
          const calls = walk.calls;
          show({ round: key, lines: calls.slice(Math.max(0, idx - 2), idx + 1).map((c, i, a) => ({ id: idx - (a.length - 1 - i), text: c.text, big: c.priority >= 8, kind: c.kind })) });
          const c = calls[idx];
          const late = wms - c.at;
          if (c.at > saidAt && late <= MAX_LATE_MS) {
            saidAt = c.at;
            say(c, late);
          }
          return;
        }
      }
      if (!ours || !r || !st.lineup || r.script.kind !== kind) {
        if (roundKey) {
          roundKey = "";
          lastIdx = -1;
          stop();
          show(EMPTY);
        }
        return;
      }
      const key = `${r.startedAt}:${r.winner}`;
      const now = performance.now();
      const ms = arenaShow.elapsed(now);
      const skipped = r.skipped ?? 0;
      if (key !== roundKey) {
        roundKey = key;
        lastIdx = -1;
        lastSkipped = skipped;
        quiet = r.speed !== 1 || skipped > 0;
        saidAt = -Infinity;
        stop();
      } else if (skipped !== lastSkipped || ms < lastMs - 50) {
        // skipped ahead or wound back: not live any more, so the voice sits the rest of it out
        quiet = true;
        stop();
      } else if (lastNow > 0 && now - lastNow > GAP_MS) stop();
      lastSkipped = skipped;
      lastMs = ms;
      lastNow = now;

      const pick = st.pick >= 0 ? st.pick : undefined;
      const picks = (st.picks ?? []).join(",");
      if (!cache || cache.script !== r.script || cache.pick !== (pick ?? -1) || cache.picks !== picks || cache.lineup !== st.lineup || cache.speed !== r.speed) {
        cache = {
          script: r.script,
          pick: pick ?? -1,
          picks,
          lineup: st.lineup,
          speed: r.speed,
          calls: callsFor(game, r.script, st.lineup, { pick, picks: st.picks, pace: r.speed, lengthsPerRace: LENGTHS_PER_RACE }),
          end: showDuration(r.script),
        };
        lastIdx = -1;
      }
      const { calls, end } = cache;
      if (ms > end + Math.max(COMMENTARY.tailMs, COMMENTARY.resultTailMs) * r.speed + 500) stop();
      const idx = callIndexAt(calls, ms);
      if (idx === lastIdx) return;
      lastIdx = idx;
      if (idx < 0) {
        show({ round: key, lines: [] });
        return;
      }
      const lines = calls.slice(Math.max(0, idx - 2), idx + 1).map((c, i, a) => ({ id: idx - (a.length - 1 - i), text: c.text, big: c.priority >= 8, kind: c.kind }));
      show({ round: key, lines });
      const c = calls[idx];
      const late = (ms - c.at) / r.speed;
      if (c.at > saidAt && !quiet && r.speed === 1 && late <= MAX_LATE_MS) {
        saidAt = c.at;
        say(c, late);
      }
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      stop();
      liveFor(null);
    };
  }, [game]);

  const current = shown.lines[shown.lines.length - 1];
  const earlier = shown.lines.slice(0, -1);
  return (
    <section className={s.ticker} data-empty={current ? undefined : "1"} aria-label="commentary">
      <div className={s.tag} aria-hidden>
        <span className={s.dot} />
        live call
      </div>
      <div className={s.lines}>
        <ol className={s.earlier} aria-hidden>
          {earlier.map((l, i) => (
            <li key={`${shown.round}:${l.id}`} data-age={earlier.length - i}>
              {l.text}
            </li>
          ))}
        </ol>
        <p className={s.now} aria-live={voice === "on" ? "off" : "polite"} aria-atomic="true">
          {current ? (
            <span key={`${shown.round}:${current.id}`} className={s.line} data-big={current.big ? "1" : undefined}>
              {current.text}
            </span>
          ) : (
            <span className={s.idle}>{game === "chog-fight" ? "The commentary starts with the ring walks, just before the bell." : "The commentary starts at the off."}</span>
          )}
        </p>
      </div>
      {voice !== "none" && (
        <button type="button" className={s.voice} onClick={() => setVoiceOn(voice !== "on")} aria-pressed={voice === "on"} aria-label={voice === "on" ? "turn the commentator's voice off" : "turn the commentator's voice on"}>
          <MicIcon off={voice !== "on"} />
          <span>{voice === "on" ? "voice on" : "voice off"}</span>
        </button>
      )}
    </section>
  );
}

function MicIcon({ off }: { off: boolean }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}
