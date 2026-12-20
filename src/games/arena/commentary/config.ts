/**
 * Commentary tunables, in one place so they can be adjusted without touching the engine.
 * Every value here only changes what is SAID and when (never who wins, the odds or the show), so
 * changing one is safe at any time; it changes the calls of past rounds on replay too.
 */
export const COMMENTARY = {
  /** speaking-time estimate (ms) for a line: base + per word + pauses; tuned against the browser's English voices at the rates in speech.ts */
  speech: { baseMs: 260, wordMs: 300, commaMs: 110, stopMs: 220, ellipsisMs: 300 },
  /** breath between two lines (ms, real time) */
  gapMs: 280,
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
  },
} as const;
