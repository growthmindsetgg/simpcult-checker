"use client";

/**
 * The commentary ticker under the stage, broadcast style: the line on air now, with the one or two
 * before it fading above, and the commentator's voice (speech.ts) saying each line as it lands.
 * Every game with commentary (commentary/index.ts's hasCommentary) gets it, in its own booth
 * (delivery.ts): the race caller for the Derby, fight night for Chog Fight, the boxing booth for
 * Moncock Fight. For any other game it renders nothing.
 *
 * Each line carries its intensity (`data-intensity` 0 steady … 3 peak), and the ticker shows it:
 * steady lines calm, a takeover hotter (the booth's colour, heavier, a quick pop and a sweep of
 * light), the peaks unmistakable (bigger, a glow, a flash, a brief shake; no movement with reduced
 * motion), and a four-bar energy meter in the tag. The ticker's height is fixed so nothing below it
 * jumps as lines change: a call of up to two lines at any intensity fits with the earlier lines
 * above it; a call that runs to three (a long one on a narrow phone) hides the earlier lines.
 *
 * Two commentators call each show (commentary/booth.ts): every line carries its `voice` (the
 * play-by-play "pbp" or the analyst "colour") and its `speaker`, and the ticker names who's talking
 * on the line on air (a chip in the booth's colours, `data-voice`) and, smaller, on the earlier ones.
 *
 * It reads the show off `arenaShow` on its own animation frame (like the scenes do) and only
 * touches React state when the line on air changes. The lines themselves are a pure function of
 * the round (commentary/), computed once per round, so every viewer hears the same general call
 * (never "your pick …").
 */
import { sentence } from "@/lib/sentence";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ARENA_GAMES, type ArenaGameId } from "../config";
import { COMMENTARY, callIndexAt, callsFor, hasCommentary, walkoutCalls, type Call, type Intensity, type Voice } from "../commentary";
import { arenaShow } from "./showStore";
import { boostCall } from "../commentary/boost";
import { boostStage } from "./three/boost/store";
import { showDuration } from "./timeline";
import { ENTRANCE } from "./three/chog/entrance";
import { LENGTH_M, S_END, S_START } from "./three/molandak/layout";
import { boothFor, intensityOfCall, type BoothId } from "./delivery";
import { MAX_LATE_MS, canSpeak, crewVoiceNames, hasVoice, isVoiceOn, liveFor, onVoiceChange, say, setVoiceOn, speechSupported, stop } from "./speech";
import { crewOf } from "../commentary/booth";
import { slotAt, slotInfo } from "../live/schedule";
import { HdVoiceSwitch } from "./voice/HdVoiceSwitch";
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
/**
 * v0.6 power boosts: the analyst's line for a boost (commentary/boost.ts, the same line for everyone:
 * seeded by the boost's id) waits out a peak and the last BOOST_FINISH_MS of the show, and is dropped
 * if it can't air within BOOST_WAIT_MS of the boost starting on screen (the banner still shows).
 */
const BOOST_WAIT_MS = 8000;
const BOOST_FINISH_MS = 6000;
/** the boost line holds at least this long on screen (or until the next play-by-play line lands) */
const BOOST_MIN_HOLD_MS = 2500;

type ShownLine = { id: number; text: string; kind: Call["kind"]; intensity: Intensity; voice?: Voice; speaker?: string };
type Shown = { round: string; lines: ShownLine[] };
const EMPTY: Shown = { round: "", lines: [] };

/** the last three lines up to `idx`, for the screen */
const windowAt = (calls: readonly Call[], idx: number): ShownLine[] =>
  calls.slice(Math.max(0, idx - 2), idx + 1).map((c, i, a) => ({ id: idx - (a.length - 1 - i), text: c.text, kind: c.kind, intensity: intensityOfCall(c), voice: c.voice, speaker: c.speaker }));
/**
 * The live round a show that started (or a walk-out whose bell rings) at performance time `lockPerf`
 * belongs to: its number picks which hand of every line pool is dealt, so consecutive rounds are
 * called in different words (commentary/core.ts's dealer). The clock says which round it is, for
 * every viewer the same; undefined for a show that isn't on a live round's lock (a solo show, a
 * replay, a wrong clock), which is then dealt from its own seed alone.
 */
const ROUND_SLACK_MS = 20_000;
function roundAt(game: ArenaGameId, lockPerf: number): number | undefined {
  const lock = Date.now() - (performance.now() - lockPerf);
  const slot = slotAt(game, lock);
  return Math.abs(slotInfo(game, slot).lockAt - lock) <= ROUND_SLACK_MS ? slot : undefined;
}
/** what the ticker calls a commentator: the first name ("Kat"), the full one in the tooltip */
const firstName = (speaker: string) => speaker.split(" ")[0];
/** the voice button's tooltip: who is in the booth and the device voice each of them got */
function voiceTitle(id: BoothId): string {
  const crew = crewOf(id);
  const v = crewVoiceNames(id);
  const short = (n: string | null) => (n ? n.replace(/^(Microsoft|Google)\s+/, "").replace(/\s+-\s+.*$/, "") : "no voice");
  return `${crew.pbp.short}: ${short(v.pbp)} · ${crew.colour.short}: ${short(v.colour)}${v.shared ? " (shared, pitched)" : ""}`;
}

const IDLE: Record<ArenaGameId, string> = {
  "chog-fight": "The commentary starts with the ring walks, just before the bell.",
  "moncock-fight": "The commentary starts at the bell.",
  "molandak-race": "The commentary starts at the off.",
};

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
  const tickerRef = useRef<HTMLElement>(null);
  const nowRef = useRef<HTMLParagraphElement>(null);
  const booth = boothFor(game);

  // a call that runs to a third line (a long one on a narrow phone): the earlier lines make way, so
  // the ticker keeps its height. Measured, not guessed: the fonts and the width decide; re-checked
  // when the call's box changes size (a font arriving late, the phone turning).
  useLayoutEffect(() => {
    const sec = tickerRef.current;
    const line = nowRef.current?.firstElementChild as HTMLElement | null | undefined;
    if (!sec || !line) return;
    const fit = () => {
      const lh = parseFloat(getComputedStyle(line).lineHeight);
      if (lh > 0 && line.offsetHeight > lh * 2.5) sec.dataset.tight = "1";
      else delete sec.dataset.tight;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    ro.observe(line);
    return () => ro.disconnect();
  }, [shown]);

  useEffect(() => {
    const kind = ARENA_GAMES[game].kind;
    let raf = 0;
    /*
     * ONE general call for everyone (the owner's rule, 2026-12-20): the viewer's picks are never
     * handed to the commentary, so it never says "your pick …" (where it is, how it finished). What
     * you backed still shows on stage (the YOUR PICK marker, the gold row) and in the result.
     */
    let cache: { script: unknown; lineup: unknown; speed: number; calls: Call[]; end: number } | null = null;
    /** Chog Fight's ring-walk call (commentary/walkout.ts), for the lineup it was made for */
    let walk: { lineup: unknown; calls: Call[] } | null = null;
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
    // v0.6 power boosts: the boosts already called (or dropped) this round, the one on air now
    const boostsDone = new Set<string>();
    let boostOnAir: { line: ShownLine; until: number; idx: number } | null = null;
    let boostSeq = 0;
    /** the boost line to show now (null: none), calling a new boost when there's room for it */
    const boostLineAt = (idx: number, calls: readonly Call[], ms: number, end: number, now: number, mayTalk: boolean): ShownLine | null => {
      if (boostOnAir && (now > boostOnAir.until || idx !== boostOnAir.idx)) boostOnAir = null;
      if (boostOnAir) return boostOnAir.line;
      const st = boostStage.get();
      if (st.game !== game) return null;
      const onAir = idx >= 0 ? calls[idx] : null;
      const busy = (onAir && intensityOfCall(onAir) >= 3) || ms > end - BOOST_FINISH_MS;
      for (const b of st.items) {
        if (b.start < 0 || boostsDone.has(b.id)) continue;
        if (now - b.start > BOOST_WAIT_MS) {
          boostsDone.add(b.id);
          continue;
        }
        if (busy) return null;
        boostsDone.add(b.id);
        const call = boostCall(game, b.fighter, b.id, { at: ms });
        if (!call) continue;
        const line: ShownLine = { id: -1 - boostSeq++, text: call.text, kind: call.kind, intensity: intensityOfCall(call), voice: call.voice, speaker: call.speaker };
        boostOnAir = { line, until: now + Math.max(call.hold, BOOST_MIN_HOLD_MS), idx };
        if (mayTalk) say(call, 0, game);
        return line;
      }
      return null;
    };
    let lastBoostLine: ShownLine | null = null;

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
      if (ours && !r && game === "chog-fight" && st.lineup && st.closesAt != null) {
        const now = performance.now();
        const wms = ENTRANCE.windowMs - (st.closesAt - now);
        if (wms >= 0 && wms < ENTRANCE.windowMs + WALK_TAIL_MS) {
          // closesAt is anchored once a round (useLiveArena), so it keys the walk-out
          const key = `walk:${Math.round(st.closesAt)}`;
          if (key !== roundKey) {
            roundKey = key;
            lastIdx = -1;
            saidAt = -Infinity;
            quiet = false;
            stop();
          } else if (lastNow > 0 && now - lastNow > GAP_MS) stop();
          lastNow = now;
          if (!walk || walk.lineup !== st.lineup) {
            walk = { lineup: st.lineup, calls: walkoutCalls(st.lineup, { slot: roundAt(game, st.closesAt) }) };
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
          show({ round: key, lines: windowAt(calls, idx) });
          const c = calls[idx];
          const late = wms - c.at;
          if (c.at > saidAt && late <= MAX_LATE_MS) {
            saidAt = c.at;
            say(c, late, game, idx + 1 < calls.length ? calls[idx + 1].at - wms : 0);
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
        boostsDone.clear();
        boostOnAir = null;
        lastBoostLine = null;
        stop();
      } else if (skipped !== lastSkipped || ms < lastMs - 50) {
        // skipped ahead or wound back: not live any more, so the voice sits the rest of it out
        quiet = true;
        stop();
      } else if (lastNow > 0 && now - lastNow > GAP_MS) stop();
      lastSkipped = skipped;
      lastMs = ms;
      lastNow = now;

      if (!cache || cache.script !== r.script || cache.lineup !== st.lineup || cache.speed !== r.speed) {
        cache = {
          script: r.script,
          lineup: st.lineup,
          speed: r.speed,
          calls: callsFor(game, r.script, st.lineup, { pace: r.speed, lengthsPerRace: LENGTHS_PER_RACE, slot: r.speed === 1 && !skipped ? roundAt(game, r.startedAt) : undefined }),
          end: showDuration(r.script),
        };
        lastIdx = -1;
      }
      const { calls, end } = cache;
      if (ms > end + Math.max(COMMENTARY.tailMs, COMMENTARY.resultTailMs) * r.speed + 500) stop();
      const idx = callIndexAt(calls, ms);
      const boostLine = boostLineAt(idx, calls, ms, end, now, !quiet && r.speed === 1);
      if (idx === lastIdx && boostLine === lastBoostLine) return;
      const newCall = idx !== lastIdx;
      lastIdx = idx;
      lastBoostLine = boostLine;
      const base = idx < 0 ? [] : windowAt(calls, idx);
      // a boost's line goes on air after the call it interrupts (that call moves up the ticker)
      show({ round: key, lines: boostLine ? [...base.slice(-2), boostLine] : base });
      if (idx < 0 || !newCall) return;
      const c = calls[idx];
      const late = (ms - c.at) / r.speed;
      if (c.at > saidAt && !quiet && r.speed === 1 && late <= MAX_LATE_MS) {
        saidAt = c.at;
        say(c, late, game, idx + 1 < calls.length ? calls[idx + 1].at - ms : 0);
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
  const hot = current && current.intensity >= 2 ? current : null;
  return (
    <section ref={tickerRef} className={s.ticker} data-booth={booth.id} data-intensity={current ? current.intensity : undefined} data-empty={current ? undefined : "1"} aria-label="Commentary">
      {/* the sweep of light under a takeover, the flash under a peak: once per line */}
      {hot && <i key={`${shown.round}:${hot.id}`} className={s.flash} data-intensity={hot.intensity} aria-hidden />}
      <div className={s.tag} aria-hidden>
        <span className={s.dot} />
        {sentence(booth.tag)}
        <span className={s.meter}>
          <i />
          <i />
          <i />
          <i />
        </span>
      </div>
      <div className={s.lines}>
        <ol className={s.earlier} aria-hidden>
          {earlier.map((l, i) => (
            <li key={`${shown.round}:${l.id}`} data-age={earlier.length - i} data-intensity={l.intensity} data-voice={l.voice}>
              {l.speaker && <b className={s.whoEarlier}>{firstName(l.speaker)}</b>}
              {l.text}
            </li>
          ))}
        </ol>
        <p ref={nowRef} className={s.now} aria-live={voice === "on" ? "off" : "polite"} aria-atomic="true">
          {current ? (
            <span key={`${shown.round}:${current.id}`} className={s.line} data-intensity={current.intensity} data-voice={current.voice}>
              {current.speaker && (
                <span className={s.who} data-voice={current.voice} title={current.speaker}>
                  {firstName(current.speaker)}
                </span>
              )}
              {current.text}
            </span>
          ) : (
            <span className={s.idle}>{IDLE[game]}</span>
          )}
        </p>
      </div>
      <HdVoiceSwitch>
        {voice !== "none" && (
          <button
            type="button"
            className={s.voice}
            onClick={() => setVoiceOn(voice !== "on")}
            aria-pressed={voice === "on"}
            aria-label={voice === "on" ? "Turn the commentator's voice off" : "Turn the commentator's voice on"}
            title={voiceTitle(booth.id)}
          >
            <MicIcon off={voice !== "on"} />
            <span>{voice === "on" ? "Voice on" : "Voice off"}</span>
          </button>
        )}
      </HdVoiceSwitch>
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
