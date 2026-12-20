/**
 * Commentary tunables, in one place so they can be adjusted without touching the engine.
 * Every value here only changes what is SAID and when (never who wins, the odds or the show), so
 * changing one is safe at any time; it changes the calls of past rounds on replay too.
 *
 * THE TONE MAP (how hot each moment is: `intensity` below). Every line carries an intensity, the
 * one dial the delivery follows (ui/delivery.ts: pace, pitch, loudness, beats, the crowd under the
 * line, the sting; the ticker's look):
 *   0 steady  the normal run of play: the running order, the feel-out, a clean single shot,
 *             slips, clinches, the stats, a close round at the bell
 *   1 lifted  something is building: a pass, a chaser closing, a leader going clear, a bunch, the
 *             lap, a two-shot combination, a taunt, ten seconds left, the replay, the placings
 *   2 surge   a takeover or a big move: a lead change, a duel, a run from the back, a late surge,
 *             the bell lap, the final turn, the straight, a big shot, a combination of three or
 *             more, a fighter taking control, a fighter hurt, getting up from a knockdown
 *   3 peak    the decisive seconds: a lead change from the final turn, a level finish, the last
 *             strides, the photo, the line and the result, a knockdown, the KO, the count of ten
 * The intent behind each tier (pace, pitch, pauses, crowd) is in
 * .claude/skills/live-commentary/references/intensity-map.md; its "wanted" column is this table.
 *
 * Each slot's draft picks a key here at the moment it is said (race.ts, fight.ts, walkout.ts), so
 * a deferred line gets the heat of the moment it is actually said in. The few places this table
 * departs from the map, on purpose: a runaway line (`line.wide`) is still a 3 (the finish is
 * always a peak), Moncock's big shot is a 2 like Chog's (a big shot is a takeover; the boxing
 * booth's restraint is in its words and its voice), and a slip of a slam or a kick is lifted in
 * Chog's booth like a whiff is.
 *
 * Per-tier dealing: every line in the line files is written for a tier; a moment is dealt a line
 * of its own tier, and the nearest tiers join in when its own has fewer than `minTierLines` left
 * that fit (core.ts dealer). So the tables decide the heat, the lines follow.
 */
import type { HeatTable } from "./core";

export const COMMENTARY = {
  /** speaking-time estimate (ms) for a line: base + per word + pauses; tuned against the browser's English voices at the rates in speech.ts */
  speech: { baseMs: 260, wordMs: 300, commaMs: 110, stopMs: 220, ellipsisMs: 300 },
  /** breath between two lines (ms, real time) */
  gapMs: 280,
  /** the longest a line may be once filled in (characters): the ticker's two lines on a phone; a longer one is not dealt */
  maxChars: 100,
  /** a line may still be running this long after the show ends (ms); the voice is cut at end + resultTailMs + 500 */
  tailMs: 1500,
  /**
   * the result of the show (the line, the photo's call, the knockout and the winner) may run this
   * far past the end (real ms) rather than be dropped: a short tail, or a faster reduced-motion show
   */
  resultTailMs: 3500,
  /** the same kind of line no closer than this (ms, show clock); kinds not listed: no limit */
  kindGapMs: {
    order: 7000,
    gap: 6000,
    closing: 7000,
    bunch: 14000,
    move: 3500,
    pass: 1800,
    surge: 2500,
    control: 12000,
    defence: 9000,
    land: 5000,
    clinch: 6000,
    feel: 7000,
    stats: 14000,
    taunt: 6000,
    jab: 15000,
    // Chog Fight v3
    stuffed: 7000,
    ground: 5000,
  } as Readonly<Record<string, number>>,
  /** kinds that share one kindGap (a slip, a whiff and a block are all "nothing landed") */
  kindGroup: { slip: "defence", whiff: "defence", block: "defence" } as Readonly<Record<string, string>>,
  /** the viewer's pick: at most this many mid-show mentions, this far apart (ms), plus one after the result */
  pick: { max: 3, spacingMs: 9000 },
  race: {
    /**
     * The whole race (all laps) in lengths, for gaps and margins: the Molandak oval is 3 laps of
     * about 89.1 m (1.5 × the v3 oval's 59.4 m) and a Molandak is 0.66 m nose to tail
     * (molandak/layout.ts: (S_END − S_START) / LENGTH_M ≈ 405). The ticker passes the scene's own
     * figure per show (`lengthsPerRace`), so the HUD board, the winner card and the commentary
     * always agree; this default only matters to callers that don't.
     */
    lengthsPerRace: 405,
    /** the race length (lengths) the move, closing and surge thresholds in race.ts were tuned on; they scale with lengthsPerRace / tunedLengths */
    tunedLengths: 270,
    /** the top two this far apart (lengths) or more get the ".wide" lines (nobody "poised" or "stalking" twenty lengths back) */
    wideLengths: 6,
    /** where the final turn and the home straight start, as a fraction of the race (same oval) */
    turnAt: 0.85,
    homeAt: 0.945,
    /** below this many lengths the top two are "locked together" (nobody is named as leading) */
    levelLengths: 0.33,
    /** a lead change counts once held this long (ms): duels swap the lead on every stride */
    leadHoldMs: 500,
    /** the leader's advantage is called as it opens past each of these (lengths) */
    gapSteps: [3, 6, 9, 13],
    /** a finish closer than this (lengths) is called as a photo even when the script doesn't say so (v2/v3) */
    photoLengths: 0.35,
    /**
     * v2/v3 tight finishes (no photo lamp in the scene): the result is said this long after the
     * line. A v4 photo waits for the judge's call instead (molandak/photo.ts: PHOTO.resolveMs).
     */
    photoResultMs: 1300,
    /** the "it's a photo!" line may run this far past the judge's call (ms) before the result */
    photoSlackMs: 600,
    /** the straight's lines naming the third ({c}) only when it is this close to the leader (lengths) */
    threeLengths: 2.5,
    /**
     * an outsider: a runner whose win chance (weight / total) is under this share of an even
     * chance (1 / runners): a long shot (the Derby's odds are steep: half the runners are under
     * half an even chance, so this is about the longest third of the field). The favourite is the
     * single heaviest weight. Public facts (the odds).
     */
    outsiderShare: 0.2,
    /** a favourite's win is called as the favourite's ("The favourite obliges!") in this share of races (the rest get the plain lines) */
    favLineShare: 0.5,
  },
  fight: {
    /** a landed blow this heavy (HP) is a "big shot" */
    bigDmg: 10,
    /** a landed blow this heavy (HP) gets a line when nothing bigger is happening */
    landDmg: 5,
    /** momentum (damage over the last 10 s, -1..1) past this means someone is in control */
    controlAt: 0.4,
    /** HP marks that trigger a "hurt" line the first time a fighter drops below them */
    hurtAt: [40, 20],
    /** a feel-out line is the round's own (`feel.early` in round one, `feel.late` after) in this share of lulls; the rest are round-neutral `feel` */
    feelRoundShare: 0.5,
    /** the boxing booth: the jab gets a line on a fighter's jabRun-th landed jab of a round (a fighter lands one or two in a typical round) */
    jabRun: 3,
    /** the boxing booth: accuracy is worth a line once a fighter has thrown this many, lands at least accuracyAt (a fighter typically lands about a third), and beats the other's rate by accuracyEdge */
    accuracyThrown: 10,
    accuracyAt: 0.4,
    accuracyEdge: 0.1,
  },
  /**
   * How hot each moment is: pool (or pool:context) → tier, or one tier per phase. Read by the
   * engine through core.ts heatOf (a missing key falls back to its pool, then its parent pool).
   */
  intensity: {
    /** the dealer widens to the nearest tiers when a moment's own tier has fewer lines than this left */
    minTierLines: 3,
    /**
     * The Derby. Phases: [the first lap (the leader under a third of the race), the running, from
     * the final turn (the leader past race.turnAt)]. Contexts the engine adds:
     *   gap:wide / nearLine:wide   the leader 6 L (race.wideLengths) or more clear: a runaway is calmer
     *   surge.home                 a surge once the leader is past race.homeAt: the straight, a peak
     *   lead.late                  a lead change from the final turn on: a race-winning moment
     *   .level / .wide pools       locked together goes up, a big lead comes down
     * Nothing after the line is above 2 (the decrescendo), the pick's loss is said gently (0).
     */
    race: {
      off: 2,
      off2: 2,
      early: 1,
      "early.level": 1,
      order: 0,
      "order.wide": 0,
      "order.level": 0,
      order3: 0,
      "order3.wide": 0,
      "order3.level": 0,
      order2: 0,
      "order2.wide": 0,
      "order2.level": 0,
      lead: 2,
      "lead.fav": 2,
      "lead.outsider": 2,
      "lead.late": 3,
      duel: [2, 2, 3],
      pass: [1, 1, 2],
      move: 2,
      "move.last": 2,
      gap: 1,
      "gap:wide": 0,
      closing: [1, 1, 2],
      bunch: 1,
      bunch3: 1,
      lap: 1,
      "lap.level": 2,
      bell: 2,
      "bell.level": 3,
      turn: 2,
      "turn.wide": 1,
      "turn.level": 3,
      straight: 2,
      "straight.wide": 1,
      "straight.level": 3,
      surge: 2,
      "surge.field": 2,
      "surge.home": 3,
      fade: 1,
      nearLine: 3,
      "nearLine:wide": 2,
      "nearLine.closing": 3,
      "nearLine.level": 3,
      photo: 3,
      result: 3,
      photoQuick: 3,
      line: 3,
      "line.wide": 3,
      "line.wire": 3,
      "line.fromBack": 3,
      "line.fav": 3,
      "line.outsider": 3,
      placings: 1,
      "placings.two": 1,
      "pick.lead": 1,
      "pick.near": 1,
      "pick.mid": 1,
      "pick.back": 0,
      "pick.won": 2,
      "pick.placed": 1,
      "pick.lost": 0,
    } as HeatTable,
    /**
     * Chog Fight (fight night). Phases: [round one, the middle round, the last round]: late
     * drama rises. Contexts the engine adds:
     *   round.mid:kd   the round before had a knockdown: the stakes are up
     *   whiff:big / slip:big   the blow missed or slipped was a slam or a kick (the crowd's "ooh")
     *   combo:big      a combination of three landed; combo:huge four or more
     *   control        the first call for a fighter, or control swinging back; control.still the
     *                  same fighter again (a step down); control:kd the fighter who has just scored
     *                  a knockdown pressing on (it smells the finish)
     */
    fightNight: {
      intro: 2,
      "intro.fav": 1,
      "round.first": 2,
      "round.mid": 1,
      "round.mid:kd": 2,
      "round.last": 2,
      feel: 0,
      "feel.early": 0,
      "feel.late": 0,
      land: 0,
      slip: 0,
      "slip:big": 1,
      whiff: 0,
      "whiff:big": 1,
      block: 0,
      big: 2,
      combo: [1, 1, 2],
      "combo:big": 2,
      "combo:huge": 2,
      hurt: 2,
      control: 2,
      "control.still": 1,
      "control:kd": 2,
      clinch: 0,
      "clinch.long": 1,
      taunt: 1,
      stats: 0,
      tenSecs: 1,
      down: 3,
      "down.again": 3,
      up: 2,
      "roundEnd.kd": 1,
      "roundEnd.big": 1,
      "roundEnd.edge": 0,
      "roundEnd.even": 0,
      ko: 3,
      winner: 3,
      replay: 1,
      "verdict.war": 2,
      "verdict.comeback": 2,
      "verdict.dominant": 1,
      verdict: 1,
      "pick.ahead": 1,
      "pick.behind": 1,
      "pick.level": 1,
      "pick.won": 2,
      "pick.lost": 0,
      // Chog Fight v3: wrestling and flying moves surge, the near-fall at two and the three peak;
      // the judges' cards are read flat, the last card and the suspense build, the hand raise peaks
      takedown: [1, 2, 2],
      "takedown:big": 2,
      "takedown.cover": 2,
      stuffed: 1,
      ground: 1,
      flying: 2,
      "flying.miss": 1,
      "flying.cover": 2,
      cover: 2,
      nearFall: 3,
      "nearFall.one": 2,
      pin: 3,
      "winner.pin": 3,
      distance: 2,
      judges: 1,
      scorecard: 1,
      "scorecard.last": 2,
      suspense: 2,
      "suspense.split": 2,
      raise: 3,
      "raise.split": 3,
    } as HeatTable,
    /**
     * Moncock Fight (the boxing booth): calmer at 0 and 1 so the peaks land harder. As Chog's
     * table, except: the introductions and the first bells are facts (1), a combination is a
     * takeover only at four (or three in the last round), control is analysis (1) until the last
     * round, the cards are read calmly (0), and the booth's own colour: the count over a
     * knockdown (count, 2), its scorecard early in a round (card, 0), the jab and accuracy (0).
     * A repeated control call stays in `control` at control:again (the booth has no control.still).
     */
    boxing: {
      intro: 1,
      "intro.fav": 1,
      "round.first": 1,
      "round.mid": 1,
      "round.mid:kd": 1,
      "round.last": 2,
      feel: 0,
      "feel.early": 0,
      "feel.late": 0,
      land: 0,
      slip: 0,
      "slip:big": 0,
      whiff: 0,
      "whiff:big": 1,
      block: 0,
      big: 2,
      combo: 1,
      "combo:big": [1, 1, 2],
      "combo:huge": 2,
      hurt: 2,
      control: [1, 1, 2],
      "control:again": 1,
      "control:kd": 2,
      clinch: 0,
      "clinch.long": 1,
      taunt: 1,
      stats: 0,
      accuracy: 0,
      jab: 0,
      card: 0,
      "card.level": 0,
      tenSecs: 1,
      down: 3,
      "down.again": 3,
      count: 2,
      up: 2,
      "roundEnd.kd": 1,
      "roundEnd.big": 0,
      "roundEnd.edge": 0,
      "roundEnd.even": 0,
      ko: 3,
      winner: 3,
      replay: 1,
      "verdict.war": 1,
      "verdict.comeback": 1,
      "verdict.dominant": 1,
      verdict: 1,
      "pick.ahead": 1,
      "pick.behind": 1,
      "pick.level": 1,
      "pick.won": 2,
      "pick.lost": 0,
    } as HeatTable,
    /** Chog Fight's ring walks: hype, not climax (3 is saved for the fight) */
    walkout: {
      open: 2,
      red: 2,
      blue: 2,
      fav: 1,
      dog: 1,
      even: 1,
      tape: 2,
      tapeEven: 2,
      pick: 1,
    } as HeatTable,
  },
} as const;
