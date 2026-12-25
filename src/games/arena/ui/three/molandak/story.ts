/**
 * The race's story, worked out once per round from the script (pure, cached by script):
 *   events  the HUD's caption: where the race is and who leads (the off, lead changes, surges,
 *           the laps, the bell, the run-in, the finish with its true margin). The spoken, live
 *           call is the commentary engine's (src/games/arena/commentary); this stays a terse
 *           status line beside it, worded with the same lengths.
 *   leads   who leads from when (a lead held for 400 ms), so the caption never names a runner that
 *           has just been passed
 *   shots   the camera plan: which shot is live when, keyed to where the leader is on the oval
 *           and to when the winner crosses, merged so no shot is shorter than MIN_SHOT
 * Both are sampled from the same functions the scene draws with, so the words and the pictures
 * always agree with the race.
 */
import type { RaceScript } from "../../../engine";
import { COMMENTARY } from "../../../commentary/config";
import { lengthsShort, photoLengthsShort } from "../../../commentary/lengths";
import { photoPlanOf } from "./photo";
import { HOME_RUN, LAP, LAPS, LENGTH_M, S_END, distancesAt, lapOf, orderOf, planOf, segmentOf, type Seg } from "./layout";

export type RaceEvent =
  | { ms: number; kind: "gate" }
  | { ms: number; kind: "off"; lane: number }
  | { ms: number; kind: "lead"; lane: number }
  | { ms: number; kind: "surge"; lane: number; place: number }
  | { ms: number; kind: "lap"; lap: number; lane: number }
  | { ms: number; kind: "bell"; lane: number; lengths: number }
  | { ms: number; kind: "runin"; lane: number; lengths: number }
  /** a v4 photo: on the line, before the judge's call (names nobody) */
  | { ms: number; kind: "photo" }
  | { ms: number; kind: "finish"; lane: number; lengths: number; second: number; /** called as a photo (the script's photo, or a tight v2/v3 finish) */ photo: boolean };

export type ShotKind = "gate" | "stand" | "bend1" | "back" | "bend2" | "wide" | "headon" | "photo" | "winner";
export type Shot = { kind: ShotKind; from: number; to: number };

export type Story = {
  events: RaceEvent[];
  /** the leader at the off, then every change of leader that held */
  leads: { ms: number; lane: number }[];
  shots: Shot[];
  /** winner's margin over second (lengths) */
  margin: number;
  /** each lane's lengths behind the winner as the winner hit the line */
  behind: number[];
};

const MIN_SHOT = 1700;
const STEP = 50;
const stories = [new WeakMap<RaceScript, Story>(), new WeakMap<RaceScript, Story>()];

const PRIORITY: Record<RaceEvent["kind"], number> = { gate: 0, off: 5, surge: 1, lead: 2, lap: 3, bell: 4, runin: 4, photo: 8, finish: 9 };

/** `calm` (reduced motion: the show runs 2.5× faster) keeps the camera on a few long shots */
export function storyOf(s: RaceScript, winner: number, calm = false): Story {
  const cache = stories[calm ? 1 : 0];
  const hit = cache.get(s);
  if (hit) return hit;
  const plan = planOf(s);
  const n = s.splits.length;
  const wc = plan.cross[winner] ?? plan.cross[s.order[0]];
  const dist: number[] = [];
  const ord: number[] = [];

  /* ── commentary ─────────────────────────────────────────────────────────────────────── */
  const raw: RaceEvent[] = [{ ms: 0, kind: "gate" }];
  const history: { ms: number; rank: number[] }[] = [];
  let leader = -1;
  let leaderSince = 0;
  let announcedLeader = -1;
  const leads: Story["leads"] = [];
  let lastLap = 1;
  let runin = false;
  const lastSurge = new Array(n).fill(-1e9);
  for (let ms = plan.runStart; ms < wc; ms += STEP) {
    distancesAt(s, ms, dist);
    orderOf(dist, [], ord);
    const rank = new Array(n);
    ord.forEach((l, k) => (rank[l] = k));
    history.push({ ms, rank });
    const lead = ord[0];
    const gapL = (dist[ord[0]] - dist[ord[1]]) / LENGTH_M;
    if (ms === plan.runStart) {
      raw.push({ ms: ms - 150, kind: "off", lane: lead });
      leader = announcedLeader = lead;
      leaderSince = ms;
      leads.push({ ms: ms - 150, lane: lead });
    }
    if (lead !== leader) {
      leader = lead;
      leaderSince = ms;
    }
    // a lead change counts once the new leader has held it for 400 ms
    if (leader !== announcedLeader && ms - leaderSince >= 400) {
      raw.push({ ms: leaderSince, kind: "lead", lane: leader });
      leads.push({ ms: leaderSince, lane: leader });
      announcedLeader = leader;
    }
    // a surge: up two or more places in two seconds, into the top three
    const back = history[Math.max(0, history.length - 1 - Math.round(2000 / STEP))];
    for (let l = 0; l < n; l++) {
      if (rank[l] <= 2 && rank[l] > 0 && back.rank[l] - rank[l] >= 2 && ms - lastSurge[l] > 4000) {
        raw.push({ ms, kind: "surge", lane: l, place: rank[l] });
        lastSurge[l] = ms;
      }
    }
    const lap = lapOf(dist[lead]);
    if (lap !== lastLap) {
      lastLap = lap;
      raw.push(lap === LAPS ? { ms, kind: "bell", lane: lead, lengths: gapL } : { ms, kind: "lap", lap, lane: lead });
    }
    if (!runin && dist[lead] >= S_END - HOME_RUN) {
      runin = true;
      raw.push({ ms, kind: "runin", lane: lead, lengths: gapL });
    }
  }
  // the finish: the true margin, from where the runner-up was when the winner's nose hit the line
  distancesAt(s, wc, dist);
  const fin = s.order.length ? s.order : [winner];
  const second = fin.find((l) => l !== winner) ?? winner;
  const margin = Math.max(0, (S_END - dist[second]) / LENGTH_M);
  const behind = dist.slice(0, n).map((d, l) => (l === winner ? 0 : Math.max(0, (S_END - d) / LENGTH_M)));
  // a v4 photo: the caption says "photo" on the line and names the winner only at the judge's call
  const pp = photoPlanOf(s, winner);
  raw.push({ ms: pp ? Math.max(wc, pp.resolve) : wc, kind: "finish", lane: winner, lengths: margin, second, photo: s.photo === true || margin < COMMENTARY.race.photoLengths });

  // thin the chatter: keep a line on air at least 1.4 s unless something bigger happens
  raw.sort((a, b) => a.ms - b.ms);
  const events: RaceEvent[] = [];
  for (const e of raw) {
    const prev = events[events.length - 1];
    if (prev && e.ms - prev.ms < 1400) {
      if (PRIORITY[e.kind] > PRIORITY[prev.kind]) events[events.length - 1] = e;
      else if (PRIORITY[e.kind] >= 4) events.push(e);
      continue;
    }
    events.push(e);
  }
  if (pp) {
    // the photo on the line, and nothing else until the call
    for (let i = events.length - 1; i >= 0; i--) if (events[i].kind !== "finish" && events[i].ms >= wc) events.splice(i, 1);
    events.splice(events.findIndex((e) => e.kind === "finish"), 0, { ms: wc, kind: "photo" });
  }

  /* ── camera plan ─────────────────────────────────────────────────────────────────────── */
  const lapMs = (wc - plan.runStart) / LAPS;
  const short = calm || lapMs < 6000; // reduced motion, or an old-length (~8 s) race: fewer, wider shots
  const photoFrom = wc - Math.min(600, lapMs * 0.2);
  const raw2: Shot[] = [];
  const push = (kind: ShotKind, ms: number) => {
    const last = raw2[raw2.length - 1];
    if (last && last.kind === kind) return;
    if (last) last.to = ms;
    raw2.push({ kind, from: ms, to: Infinity });
  };
  push("gate", -1);
  const headonFrom = (() => {
    for (let ms = plan.runStart; ms < wc; ms += STEP) {
      distancesAt(s, ms, dist);
      if (Math.max(...dist.slice(0, n)) >= S_END - HOME_RUN - 5) return ms;
    }
    return wc;
  })();
  const seg2shot = (seg: Seg, lap: number): ShotKind => {
    if (seg === "home" || seg === "run-in") return lap === 2 && seg === "home" ? "wide" : "stand";
    if (seg === "bend1") return lap === 2 ? "wide" : "bend1";
    if (seg === "back") return "back";
    return "bend2";
  };
  for (let ms = plan.runStart + 450; ms < photoFrom; ms += STEP) {
    if (short) {
      push("wide", ms);
      continue;
    }
    if (ms >= headonFrom) {
      push("headon", ms);
      continue;
    }
    distancesAt(s, ms, dist);
    const lead = Math.max(...dist.slice(0, n));
    push(seg2shot(segmentOf(lead), lapOf(lead)), ms);
  }
  push("photo", photoFrom);
  push("winner", wc + 1300);

  // merge shots shorter than MIN_SHOT into the one before (the gate, photo and winner shots stay)
  const shots: Shot[] = [];
  let carry = -1;
  for (const sh of raw2) {
    const prev = shots[shots.length - 1];
    const len = sh.to - sh.from;
    const keep = sh.kind === "photo" || sh.kind === "winner" || sh.kind === "gate" || (sh.kind === "headon" && len >= 800);
    if (carry >= 0) {
      // a short shot straight after the break hands its time to the next one
      sh.from = carry;
      carry = -1;
    }
    if (prev && !keep && len < MIN_SHOT && prev.kind === "gate") {
      carry = sh.from;
      continue;
    }
    if (prev && !keep && len < MIN_SHOT) {
      prev.to = sh.to;
      continue;
    }
    if (prev && prev.kind === sh.kind) {
      prev.to = sh.to;
      continue;
    }
    shots.push({ ...sh });
  }
  // a too-short shot right before a kept one is folded back too
  for (let i = shots.length - 2; i > 0; i--) {
    if (shots[i].to - shots[i].from < MIN_SHOT * 0.6 && shots[i].kind !== "photo" && shots[i].kind !== "headon") {
      shots[i - 1].to = shots[i].to;
      shots.splice(i, 1);
    }
  }
  const story = { events, leads, shots, margin, behind };
  cache.set(s, story);
  return story;
}

export const shotAt = (st: Story, ms: number): Shot => {
  for (let i = st.shots.length - 1; i >= 0; i--) if (ms >= st.shots[i].from) return st.shots[i];
  return st.shots[0];
};

/** the line on air at `ms` (null before the first) */
export const eventAt = (st: Story, ms: number): RaceEvent | null => {
  let e: RaceEvent | null = null;
  for (const ev of st.events) {
    if (ev.ms <= ms) e = ev;
    else break;
  }
  return e;
};

const ordinal = (k: number) => `${k + 1}${k === 0 ? "st" : k === 1 ? "nd" : k === 2 ? "rd" : "th"}`;

/** "1¾ lengths", "a neck", … (the commentary's buckets, so the board, the card and the call agree) */
export const lengthsText = (l: number): string => lengthsShort(l);

/** the HUD's status line: the lap and who leads, terse on purpose (the live call is the ticker's) */
export function eventText(e: RaceEvent, name: (lane: number) => string): string {
  switch (e.kind) {
    case "gate":
      return "In the gate";
    case "off":
      return `Lap 1 of ${LAPS}`;
    case "lead":
      return `${name(e.lane)} leads`;
    case "surge":
      return `${name(e.lane)} up to ${ordinal(e.place)}`;
    case "lap":
      return `Lap ${e.lap} of ${LAPS} · ${name(e.lane)} leads`;
    case "bell":
      return `Final lap · ${name(e.lane)} leads`;
    case "runin":
      return e.lengths >= COMMENTARY.race.levelLengths ? `Home straight · ${name(e.lane)} by ${lengthsText(e.lengths)}` : "Home straight · level";
    case "photo":
      return "Photo · too close to call";
    case "finish":
      return e.photo ? `Photo · ${name(e.lane)} by ${photoLengthsShort(e.lengths)}` : `${name(e.lane)} by ${lengthsText(e.lengths)}`;
  }
}

/** how long a line of news stays before the caption goes back to the lap and who leads */
const NEWS_MS = 3000;

/**
 * The HUD's caption at `ms` (null before the first): each line of news for NEWS_MS, then the lap and
 * who leads. News about a leader ends early when that runner is passed, so the caption is never wrong
 */
export function captionAt(st: Story, ms: number, name: (lane: number) => string): string | null {
  const ev = eventAt(st, ms);
  if (!ev) return null;
  if (ev.kind === "gate" || ev.kind === "photo" || ev.kind === "finish") return eventText(ev, name);
  let lead = ev.lane;
  for (const l of st.leads) {
    if (l.ms > ms) break;
    lead = l.lane;
  }
  const holds = ev.kind === "off" || (ev.kind === "surge" ? ev.lane !== lead : ev.lane === lead);
  // with more news a moment away, the line stays until then
  const next = st.events.find((e) => e.ms > ev.ms)?.ms ?? 0;
  if (holds && ms - ev.ms < (next < ev.ms + NEWS_MS + 1200 ? Math.max(NEWS_MS, next - ev.ms) : NEWS_MS)) return eventText(ev, name);
  let where = `Lap 1 of ${LAPS}`;
  for (const e of st.events) {
    if (e.ms > ms) break;
    if (e.kind === "lap") where = `Lap ${e.lap} of ${LAPS}`;
    else if (e.kind === "bell") where = "Final lap";
    else if (e.kind === "runin") where = "Home straight";
  }
  return `${where} · ${name(lead)} leads`;
}

/** for the HUD's lap line: the leader's lap, or 0 before the off */
export const lapLabel = (leadS: number, started: boolean) => (started ? Math.min(LAPS, Math.max(1, Math.floor(leadS / LAP) + 1)) : 0);
