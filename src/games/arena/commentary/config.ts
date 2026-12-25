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

/** one member of a booth: the voice build picks a voice from `gender` and `voice` (the delivery it wants) */
export type Commentator = {
  /** who they are on screen and when the partner talks to them ("Kat, look at this!") */
  name: string;
  short: string;
  gender: "male" | "female";
  /** what the voice should sound like (for the voice build: accent, age, delivery) */
  voice: string;
};
export type Crew = { readonly pbp: Commentator; readonly colour: Commentator };

export const COMMENTARY = {
  /**
   * speaking-time estimate (ms) for a line at delivery.ts's refRate: base + per word + pauses. Fitted
   * (v0.7.5) to 147 lines timed on Edge's Andrew and Ava and Chrome's Google UK Male and US English:
   * a stop is worth about 300 ms and a comma 250, two to three times what was assumed before.
   */
  speech: { baseMs: 440, wordMs: 245, commaMs: 240, stopMs: 310, ellipsisMs: 250 },
  /** the least silence between any two lines (ms, real time): a quick hand-off. How much there really is: `rhythm` */
  gapMs: 100,
  /**
   * THE RHYTHM (v0.7.5): silence is part of the call. People don't talk at a metronome: they jump in
   * on a big shot, let the crowd have a knockdown, and leave a lull alone. Every silence is drawn from
   * a range by the moment (from the show's seed, so everyone hears the same show); before this, a
   * reply always came exactly 280 ms after the line it answered, and two thirds of a show was talk.
   * All in real ms, [least, most].
   */
  rhythm: {
    /**
     * the silence a line needs around it, by how much it matters (its slot's priority): the big
     * calls go in at their moment; the run of play has room to breathe; chatter (the feel-out, the
     * stats, a slip, the running order) only goes into a real lull, never squeezed between two calls
     */
    air: {
      big: [160, 420],
      /** the show's own ritual (the count, the cover, the cards, the photo and its verdict): on its beat, whatever was said before */
      ritual: [0, 180],
      play: [380, 1150],
      chat: [900, 2700],
    },
    /** slots at or above this priority are "big", at or below `chatAt` "chat", the rest "play" */
    bigAt: 7,
    chatAt: 3,
    /** low-priority kinds that are still part of the action or the show's furniture: spaced as play */
    playKinds: ["tenSecs", "card", "stuffed", "taunt", "bunch"] as readonly string[],
    ritualKinds: ["count", "up", "cover", "climb", "nearFall", "distance", "judges", "scorecard", "suspense", "photo", "result", "pick"] as readonly string[],
    /** the crowd's beat after a line, by its intensity, before anything that isn't hot itself: a big call is left alone */
    crowd: [[0, 0], [0, 300], [500, 1100], [900, 1700]],
    /** nobody but a big call speaks this close to the finish (the KO, the three, the line) */
    hushMs: 650,
    /** how long after a blow lands its call may start: nobody reacts on the same frame every time */
    lagMs: [0, 220],
    /** after the winner (or the line) is called: the crowd's moment before the replay and the verdict */
    afterResult: [700, 1500],
    /** the same after the line: the race is over sooner, and the placings still have to be read */
    afterLine: [450, 1000],
    /** the analyst: straight in on a big moment ("Ohh!"), or after a normal beat */
    react: { quickShare: 0.6, quick: [0, 160], normal: [380, 1200], roomMs: 2600 },
    /** a second thought after an "Ohh!": the moment lands first */
    afterThought: [650, 1500],
    /** the answer to the play-by-play's question: some answers come straight back, some need a think */
    answer: [140, 780],
    /** a lull is left alone this long before anyone speaks into it (room allowing) */
    lull: [900, 2200],
    /** ... and leaves at least this much of it to say something in */
    lullTalkMs: 2900,
    /** a silence this long is dead air, not a breath: the analyst may speak into it sooner after the last time */
    deadAirMs: 5600,
    /** silence after the analyst before a calm line (before a surge or a peak: booth.clearMs) */
    afterAnalyst: [250, 900],
    /** the share of silences before the next piece of action in which the analyst starts a thought and gets cut off by it */
    cutShare: 0.45,
    /** at most this many cut-off thoughts a show (a trick heard three times is a trick) */
    maxCuts: { race: 1, fightNight: 2, boxing: 1, walkout: 0 },
    /** the share of lulls given to a callback (a moment from earlier in this show), when there is one */
    callbackShare: 0.6,
    /** a moment is old enough to be called back to after this long (ms, show clock) */
    callbackAfterMs: 14_000,
  },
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
    order: 8000,
    gap: 6000,
    closing: 7000,
    bunch: 14000,
    move: 3500,
    pass: 1800,
    surge: 2500,
    control: 12000,
    defence: 9000,
    land: 5000,
    clinch: 7000,
    feel: 9000,
    stats: 24000,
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
  /**
   * The two-person booth (booth.ts): a play-by-play voice calls the action, a colour voice (the
   * analyst) adds the why, the momentum, the technique and the crowd between the action, and never
   * talks over a big moment. Every call carries `voice` ("pbp" | "colour"), `speaker` (the name)
   * and `energy` ("calm" | "build" | "peak", see `energy`). Invented people, not real commentators.
   */
  booth: {
    crew: {
      /** Chog Fight: UFC and WWE big-event energy */
      fightNight: {
        pbp: { name: "Dutch Malone", short: "Dutch", gender: "male", voice: "American male, 35-45, big-event fight-night play-by-play: punchy, rising fast, roars on the big moments" },
        colour: { name: "Kat Reyes", short: "Kat", gender: "female", voice: "American female, 30-40, former fighter turned analyst: warm, quick, confident, laughs easily, never shouts over the call" },
      },
      /** Moncock Fight: a professional boxing broadcast, two different men */
      boxing: {
        pbp: { name: "Graham Ashby", short: "Graham", gender: "male", voice: "American male (the lead voice of every booth: Aiden's accent), 50-60, measured boxing play-by-play: low, even, precise; lifts only for knockdowns and the finish" },
        colour: { name: "Leon Okafor", short: "Leon", gender: "male", voice: "American male, 35-45, former boxer turned analyst: a second man, livelier in rhythm but never louder than the play-by-play, technical, dry humour" },
      },
      /** the Molandak Derby: a race caller, with an analyst now and then */
      race: {
        pbp: { name: "Rory Quinlan", short: "Rory", gender: "male", voice: "American male (the lead voice of every booth: Aiden's accent), 40-55, racecourse caller: crisp, clipped, climbs in pitch and pace to the line" },
        colour: { name: "Fiona Hart", short: "Fiona", gender: "female", voice: "American female, 35-50, form analyst: warm, calm, conversational, knowing" },
      },
    } satisfies Record<string, Crew>,
    /**
     * The pools the analyst says ("colour"), and those either voice may say ("swing": said by the
     * voice listed first, given to the other when one voice has run too long: see maxRun). Swing
     * pools are observations, never the action itself (the feel-out, the stats, a clinch, a round's
     * summary, a taunt): the analyst never calls a blow, a takedown or the clock. Every other pool is
     * play-by-play. The colour.* pools and `throw` (the play-by-play handing over)
     * are only woven in by booth.ts.
     */
    voices: {
      race: { colour: [] as string[], swing: [] as string[] },
      fightNight: {
        colour: ["intro.fav", "replay", "rest.replay", "verdict", "verdict.comeback", "verdict.dominant", "verdict.war", "judges"],
        swing: ["feel", "feel.early", "feel.late", "stats", "clinch.long", "clinch", "roundEnd.kd", "roundEnd.edge", "roundEnd.even", "roundEnd.big", "taunt"],
      },
      boxing: {
        colour: ["intro.fav", "accuracy", "jab", "card", "card.level", "replay", "rest.replay", "verdict", "verdict.comeback", "verdict.dominant", "verdict.war"],
        swing: ["feel", "feel.early", "feel.late", "stats", "clinch.long", "clinch", "roundEnd.kd", "roundEnd.edge", "roundEnd.even", "roundEnd.big", "taunt"],
      },
      walkout: { colour: ["fav", "dog", "even"], swing: [] as string[] },
    },
    /** of the swing pools, those the analyst says first (the rest: the play-by-play first) */
    colourFirst: ["feel", "feel.early", "feel.late", "stats", "clinch.long"],
    /**
     * The longest run of lines from one voice, not counting peaks and climbs (booth.momentOf: the
     * play-by-play's big moments): held by giving a swing line to the other voice wherever one can
     * go (booth.ts alternate). The analyst is due well before it (dueRun), so most runs are two to
     * four lines; a dense stretch with nothing to give and no silence to speak in may run over
     * (under 1 run in 100, measured over 200 shows a booth). The Derby's caller has the race (no
     * swing pools: the analyst comes in now and then, never twice running).
     */
    maxRun: {
      race: { pbp: 16, colour: 1 },
      fightNight: { pbp: 6, colour: 2 },
      boxing: { pbp: 6, colour: 2 },
      walkout: { pbp: 3, colour: 2 },
    },
    /**
     * after this many play-by-play lines in a row (peaks not counted) the analyst takes the next
     * silence there's room in, whatever the shares and gaps below: keeps the two talking to each
     * other (the race's caller has the race, and the finish to itself: a longer run)
     */
    dueRun: { race: 5, fightNight: 3, boxing: 3, walkout: 99 },
    /** silence (ms, real time) a colour line leaves before a surge or a peak: the analyst never runs into the big call */
    clearMs: 800,
    /** a colour reaction no sooner than this after the last colour line (ms, show clock) */
    reactGapMs: 5000,
    /** a colour line in a lull (or the play-by-play handing over) no sooner than this after the last colour line */
    lullGapMs: 5500,
    /** a lull needs this much silence (ms, real time) before a lull line is worth it */
    lullRoomMs: 3300,
    /** the share of reactions taken (the rest left as silence: the analyst doesn't talk after every shot) */
    reactShare: 0.62,
    /** after an "Ohh!", the share that get the thought behind it too (the rest: that said it all) */
    afterGaspShare: 0.45,
    /** the share of lulls given to a hand-over (the play-by-play asks, the analyst answers) when there's room for both */
    throwShare: 0.4,
    /** the share of the analyst's own answering lines (the card, the stats) the play-by-play hands over to, room allowing */
    handOverShare: 0.6,
    /**
     * Energy: how the voice delivers a call (the voice build's main dial; `intensity` stays the fine
     * one). calm: the normal run of play (tiers 0 and 1); build: something big is happening (tier 2);
     * peak: the big moments only: every tier 3 (knockdowns, the KO and the count, the pin, a
     * kick-out at two, the hand raise, a top-rope landing, the photo, the finish, a lead change in
     * the straight) and a takeover: a play-by-play `control` call at tier 2. The analyst is never
     * peak: a colour line at tier 2 is build.
     */
    takeoverPools: ["control"] as string[],
  },
  race: {
    /**
     * The whole race (all laps) in lengths, for gaps and margins: the Molandak oval is 3 laps of
     * about 133.6 m (2.25 × the v3 oval's 59.4 m) and a Molandak is 0.66 m nose to tail
     * (molandak/layout.ts: (S_END − S_START) / LENGTH_M ≈ 607.6). The ticker passes the scene's own
     * figure per show (`lengthsPerRace`), so the HUD board, the winner card and the commentary
     * always agree; this default only matters to callers that don't.
     */
    lengthsPerRace: 607.6,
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
    /** a pass is called only when the runner was at least this many lengths behind in the seconds before (a two-way tie for an instant is no pass) */
    passLengths: 0.1,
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
      // the two-person booth (booth.ts): the analyst is steady, lifted by a lead change or a late run;
      // never after the final turn (the caller has the finish to itself)
      throw: 0,
      "colour.read": 0,
      "colour.read.level": 0,
      "colour.lull": 0,
      "colour.early": 0,
      "colour.lead": 1,
      "colour.lead.fav": 1,
      "colour.lead.outsider": 1,
      "colour.move": 1,
      "colour.gap": 0,
      "colour.surge": 1,
      "colour.fade": 0,
      // two people in a room (v0.7.5): the gasp, the thought cut off, and what was said about it, callbacks
      "colour.gasp": 1,
      "colour.cut": 0,
      "colour.resume": 1,
      "colour.back.led": 0,
      "colour.back.move": 0,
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
      "rest.replay": 1,
      "rest.out": 1,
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
      // Chog Fight v6: the climb to the top rope builds, the move off it is a peak (a miss surges)
      "flying.climb": 2,
      "flying.top": 3,
      "flying.top.cover": 3,
      "flying.top.miss": 2,
      // the two-person booth (booth.ts): the analyst reads the fight steady, reacts lifted, and is
      // urgent (2, never a peak) only for a fighter in trouble, a rising and a kick-out at two
      throw: 0,
      "colour.read": 0,
      "colour.read.level": 0,
      "colour.lull": 0,
      "colour.spec": 0,
      "colour.spec.striker": 0,
      "colour.spec.wrestler": 0,
      "colour.spec.flyer": 0,
      "colour.spec.brawler": 0,
      "colour.spec.technician": 0,
      "colour.big": 1,
      "colour.combo": 1,
      "colour.control": 1,
      "colour.hurt": 2,
      "colour.up": 2,
      "colour.takedown": 1,
      "colour.stuffed": 0,
      "colour.flying": 1,
      "colour.top": 2,
      "colour.wipeout": 1,
      "colour.nearFall": 2,
      "colour.nearFall.one": 1,
      "colour.round.kd": 0,
      "colour.round.edge": 0,
      "colour.round.even": 0,
      "colour.taunt": 1,
      // a backer's power boost (boost.ts): the analyst lifts with the crowd
      boost: 2,
      // fillers (only when the play-by-play has run long): a landed blow, a defence, the clock
      "colour.land": 0,
      "colour.defence": 0,
      "colour.clock": 1,
      // two people in a room (v0.7.5): the gasp, the thought cut off, and what was said about it, callbacks
      "colour.gasp": 1,
      "colour.cut": 0,
      "colour.resume": 1,
      "colour.back.right": 0,
      "colour.back.wrong": 0,
      "colour.back.down": 0,
      "colour.back.near": 0,
      "colour.back.miss": 0,
      "colour.back.hurt": 0,
      "colour.back.big": 0,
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
      "rest.replay": 0,
      "rest.out": 0,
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
      // the two-person booth (booth.ts): the analyst in the pit is calm, lifted only for a fighter
      // in trouble and the rising
      throw: 0,
      "colour.read": 0,
      "colour.read.level": 0,
      "colour.lull": 0,
      "colour.spec": 0,
      "colour.big": 0,
      "colour.combo": 0,
      "colour.control": 0,
      "colour.hurt": 1,
      "colour.up": 1,
      "colour.round.kd": 0,
      "colour.round.edge": 0,
      "colour.round.even": 0,
      "colour.taunt": 0,
      // a backer's power boost (boost.ts): the analyst, measured
      boost: 1,
      // fillers (only when the play-by-play has run long): a landed blow, a defence, the clock
      "colour.land": 0,
      "colour.defence": 0,
      "colour.clock": 0,
      // two people in a room (v0.7.5): the gasp, the thought cut off, and what was said about it, callbacks
      "colour.gasp": 1,
      "colour.cut": 0,
      "colour.resume": 0,
      "colour.back.right": 0,
      "colour.back.wrong": 0,
      "colour.back.down": 0,
      "colour.back.hurt": 0,
      "colour.back.big": 0,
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
      // the two-person booth (booth.ts): the analyst's word on a fighter, in place of its billing
      "colour.walk": 1,
      "colour.spec": 1,
      "colour.spec.striker": 1,
      "colour.spec.wrestler": 1,
      "colour.spec.flyer": 1,
      "colour.spec.brawler": 1,
      "colour.spec.technician": 1,
    } as HeatTable,
  },
} as const;
