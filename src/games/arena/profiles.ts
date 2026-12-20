/**
 * Who the contestants are: a fighting identity for every Chog fighter and a racing profile for
 * every Derby v4 runner, read by the form guide (live/form.ts builds its matchup and pace notes
 * from them; ui/FormGuide.tsx shows them). Pure and isomorphic, no I/O.
 *
 * Character, not odds. Nothing here touches a lineup, a weight or a result: a round's chances come
 * from rating × that round's condition alone (engine.ts). A Derby runner's `style` is the
 * DERBY_V4_ROSTER style (it shapes how a v4 race is run, never who wins), repeated here so the
 * copy can lean on it; the profile test checks they agree. A Chog fighter's style matches the word
 * its pick card has shown since launch.
 *
 * To add a contestant: add it to its roster in config.ts, then a profile here (the tests fail
 * until both exist).
 */
import type { RunStyle } from "./config";

/* ── Chog Fight ──────────────────────────────────────────────────────────────────────────── */

export type FightStyle = "brawler" | "counter-puncher" | "technician" | "power hitter" | "pressure fighter" | "slick mover";
export type Stance = "orthodox" | "southpaw" | "switch";

export type FighterProfile = {
  id: string;
  /** what the ring announcer calls it */
  nickname: string;
  style: FightStyle;
  /** the kind of that style it is, e.g. a "volume puncher" among pressure fighters */
  type: string;
  stance: Stance;
  strengths: readonly [string, string];
  weaknesses: readonly string[];
  /** the fight-week preview, two or three sentences */
  blurb: string;
};

const fighter = (p: FighterProfile) => p;

export const FIGHTERS: Readonly<Record<string, FighterProfile>> = {
  "chog-blush": fighter({
    id: "chog-blush",
    nickname: "Red Mist",
    style: "brawler",
    type: "left-hook slugger",
    stance: "orthodox",
    strengths: ["a looping left hook that has ended nights on its own", "walks through a jab to land it"],
    weaknesses: ["loads up and telegraphs the big one", "defence is mostly a forehead"],
    blurb:
      "Goes pink in the face by the second exchange and only gets more dangerous from there. Blush doesn't do feeling-out rounds: it finds the middle of the ring, plants its feet and swings for the rafters.",
  }),
  "chog-iron": fighter({
    id: "chog-iron",
    nickname: "Old Iron",
    style: "technician",
    type: "jab-first southpaw",
    stance: "southpaw",
    strengths: ["a stiff southpaw jab that dictates the range", "an iron chin: hard to hurt, harder to drop"],
    weaknesses: ["patient to a fault: will give away a round just to read you"],
    blurb:
      "Fights like it is reading from a manual it wrote itself. Iron Paw lives behind the jab, owns the centre of the ring and makes you pay for every lunge. Unglamorous, relentless, and very hard to beat clean.",
  }),
  "chog-velvet": fighter({
    id: "chog-velvet",
    nickname: "The Velvet Glove",
    style: "pressure fighter",
    type: "body snatcher",
    stance: "orthodox",
    strengths: ["digs to the body from the opening bell", "a gas tank that never seems to empty"],
    weaknesses: ["light hands: wins on volume, not with one shot", "walks onto counters coming forward"],
    blurb:
      "Soft voice, soft name, and the most uncomfortable thirty seconds you will spend in a ring. Velvet leans on you, smothers your work and goes downstairs until the elbows drop. Not a puncher: an accountant of pain.",
  }),
  "chog-spike": fighter({
    id: "chog-spike",
    nickname: "Live Wire",
    style: "pressure fighter",
    type: "volume puncher",
    stance: "switch",
    strengths: ["relentless volume: four- and five-punch combinations", "switches stance mid-flurry to find new angles"],
    weaknesses: ["leaves the chin up when the hands go", "can punch itself tired"],
    blurb:
      "Never stops throwing. Spike treats the ring like a phone booth and every exchange like a word count: more is more. When the switch-hitting clicks, opponents have no idea which side the next one is coming from.",
  }),
  "chog-midnight": fighter({
    id: "chog-midnight",
    nickname: "Lights Out",
    style: "brawler",
    type: "late-round puncher",
    stance: "orthodox",
    strengths: ["heavy hands in both fists", "gets more dangerous the longer it goes"],
    weaknesses: ["slow out of the blocks", "leaky defence once it starts trading"],
    blurb:
      "Quiet walkout, hood up, no music anyone can name. Midnight gives away the early exchanges on purpose, lets you get comfortable, then turns the lights out. The third round belongs to Midnight.",
  }),
  "chog-sugar": fighter({
    id: "chog-sugar",
    nickname: "Ninety Seconds",
    style: "pressure fighter",
    type: "first-round sprinter",
    stance: "orthodox",
    strengths: ["the fastest hands on the card", "throws everything in the first round"],
    weaknesses: ["the tank empties fast", "a chin that has been found before"],
    blurb:
      "The crowd's favourite underdog. Sugar Rush comes out like the bell was a starting gun and tries to win the whole fight in the first round. If the early storm doesn't do it, the second half can get ugly.",
  }),
  "chog-brick": fighter({
    id: "chog-brick",
    nickname: "The Champ",
    style: "slick mover",
    type: "big-frame mover",
    stance: "orthodox",
    strengths: ["footwork nothing that size should have", "a counter slam off the back foot"],
    weaknesses: ["coasts against lesser opposition", "gets bored and drawn into brawls"],
    blurb:
      "Built like the name and moves like smoke. Brick is the class of the division: makes you miss, makes you pay, and rarely looks like it is working hard. On a flat night, its own boredom is the opponent.",
  }),
  "chog-zen": fighter({
    id: "chog-zen",
    nickname: "The Monk",
    style: "counter-puncher",
    type: "patient counter-puncher",
    stance: "southpaw",
    strengths: ["timing: lands the counter in the gap you just left", "never panics, even when hurt"],
    weaknesses: ["low output: can be outworked", "happy to let whole rounds drift"],
    blurb:
      "Breathes through the nose and waits. Zen throws less than anyone on the roster and wastes almost nothing: every lead you throw is an invitation. Outworking it is easy; catching it clean is not.",
  }),
};

/**
 * The stylistic question when two styles meet: how the fight is likely to LOOK, a fight-week talking
 * point, never a hidden edge (the show's script doesn't read styles, and only the odds pick the
 * winner). Keyed by the two styles sorted alphabetically and joined with "|".
 */
const CLASH: Readonly<Record<string, string>> = {
  "brawler|brawler": "Brawler against brawler: neither takes a backward step. Expect it to be fought in the pocket, with somebody on the canvas before long.",
  "brawler|pressure fighter": "Brawler against pressure fighter: two forward-movers. The presser wants a tempo war, the brawler wants one clean shot, and the centre of the ring is the prize.",
  "brawler|technician": "Brawler against technician, the oldest question in the sport: can the brawler drag it into a fight, or will the jab keep it at the end of the punch?",
  "brawler|slick mover": "Brawler against mover: the brawler has to cut the ring off, the mover wants to make it miss and make it pay. Watch the feet in the first round.",
  "brawler|counter-puncher": "Brawler against counter-puncher: every big swing is a gift for the counter, and every counter is a gamble against a fighter who only needs one.",
  "pressure fighter|pressure fighter": "Pressure against pressure: both want to walk forward, so somebody has to give ground. Expect a frantic first round and plenty of clinching.",
  "pressure fighter|technician": "Pressure against technician: the presser has to get inside the jab, the technician wants space and angles. The body work decides who tires first.",
  "pressure fighter|slick mover": "Pressure against mover: a chase. If the pressure fighter cuts off the ring it's a fight; if not, it's target practice.",
  "counter-puncher|pressure fighter":
    "Pressure against counter: counters tend to land clean early, while the presser is still finding its range. The question is whether the counter-puncher can keep it up once the pressure starts to tell.",
  "technician|technician": "Technician against technician: a chess match. Feints, jabs, small margins, and the first one to make a mistake gets punished.",
  "slick mover|technician": "Technician against mover: skill on skill. Few wasted shots; the jab and the footwork tell you who's winning before the damage does.",
  "counter-puncher|technician": "Technician against counter-puncher: both happy to wait. Somebody has to lead, and leading is exactly what the counter-puncher wants.",
  "counter-puncher|slick mover": "Mover against counter-puncher: two fighters who would rather not lead. It could start slowly; whoever commits first takes the risk, and maybe the round.",
  "counter-puncher|counter-puncher": "Counter against counter: two fighters waiting for the other to lead. The crowd may get restless before the first real exchange.",
  "slick mover|slick mover": "Mover against mover: a lot of feints and footwork, and whoever plants the feet first sets the terms.",
  "power hitter|power hitter": "Power against power: one clean shot changes everything, from either side.",
};

/** the stylistic question for two fighters, or null if either has no profile */
export function styleClash(a: string, b: string): string | null {
  const pa = FIGHTERS[a];
  const pb = FIGHTERS[b];
  if (!pa || !pb) return null;
  const key = [pa.style, pb.style].sort().join("|");
  return CLASH[key] ?? `${cap(pa.style)} against ${pb.style}: two different ways to win a fight, one ring to settle it.`;
}

/* ── Molandak Derby (v4 stable) ────────────────────────────────────────────────────────────── */

/** the field it is best suited by, on its profile */
export type Trip = "small" | "big" | "any";

export type RunnerProfile = {
  id: string;
  /** the roster's running style (config.DERBY_V4_ROSTER) */
  style: RunStyle;
  /** how it likes to race */
  races: string;
  trip: Trip;
  /** why that trip */
  tripNote: string;
  quirk: string;
  /** the form-book comment, two or three sentences */
  blurb: string;
};

const run = (p: RunnerProfile) => p;

export const RUNNERS: Readonly<Record<string, RunnerProfile>> = {
  "dak-bolt": run({
    id: "dak-bolt",
    style: "front",
    races: "Breaks fast, goes straight to the rail and dares them to catch it.",
    trip: "small",
    tripNote: "a small field lets it lead without a fight for the rail",
    quirk: "Pricks its ears when it hears them coming and finds a little more.",
    blurb:
      "The quickest out of the stalls in the stable. Bolt doesn't do subtle: lead early, kick off the turn, hang on. On its day it makes the rest look slow; on an off day it's collared in the last fifty yards.",
  }),
  "dak-moss": run({
    id: "dak-moss",
    style: "stalker",
    races: "Settles a couple of lengths off the lead and saves ground on the inside.",
    trip: "any",
    tripNote: "uncomplicated: runs its race whatever the size of the field",
    quirk: "Runs better with a target in front of it than in the lead.",
    blurb:
      "Honest, uncomplicated, always somewhere in the picture. Moss rarely runs a bad race and rarely runs a great one: the dependable place-getter that keeps the bigger names honest.",
  }),
  "dak-comet": run({
    id: "dak-comet",
    style: "stalker",
    races: "Sits just off the pace, then quickens decisively off the home turn.",
    trip: "big",
    tripNote: "the stronger the gallop, the better its turn of foot looks",
    quirk: "Can drift left under pressure in the final furlong.",
    blurb:
      "The stable star. Comet has the class to sit anywhere and the acceleration to win from anywhere: when it pulls out and lengthens, races are over in a few strides. Beatable, but you need it to be off its game.",
  }),
  "dak-pudding": run({
    id: "dak-pudding",
    style: "closer",
    races: "Drops out last, gets going late and finishes like a train when it does.",
    trip: "big",
    tripNote: "needs a big field and a strong pace to have something to run at",
    quirk: "Gets outpaced early in small fields and never quite catches up.",
    blurb:
      "The stable's lovable plodder: slowest early, often fastest late, rarely in time. When the pace collapses up front, Pudding is the one picking them off in the final furlong at a big price.",
  }),
  "dak-rocket": run({
    id: "dak-rocket",
    style: "front",
    races: "Blasts out and tries to burn them off before halfway.",
    trip: "small",
    tripNote: "in a small field, flat out is often long enough",
    quirk: "Over-races if taken on for the lead; much better left alone in front.",
    blurb:
      "All engine, not much brake. Rocket goes as fast as it can for as long as it can, and in a small field that's often enough. Taken on early by another front-runner, it can empty out quickly.",
  }),
  "dak-drift": run({
    id: "dak-drift",
    style: "closer",
    races: "Settles at the back and swings wide for a clear run in the straight.",
    trip: "big",
    tripNote: "goes round the traffic rather than through it, so a big field holds no fears",
    quirk: "Covers extra ground round the outside, every single time.",
    blurb:
      "Never in a hurry. Drift sits last, swings wide off the turn and comes home down the middle of the track. It gives away ground doing it, but it never gets boxed in.",
  }),
  "dak-quill": run({
    id: "dak-quill",
    style: "closer",
    races: "Waits on the inside and needs a gap to open in the straight.",
    trip: "small",
    tripNote: "fewer runners, fewer walls in front of it",
    quirk: "A hard-luck story waiting to happen: finds trouble in traffic.",
    blurb:
      "Sharp, nimble, and forever looking for a way through. Quill has a genuine late kick, but it likes to come up the rail, and the rail is where the doors close. Give it daylight and it's dangerous.",
  }),
  "dak-tumble": run({
    id: "dak-tumble",
    style: "stalker",
    races: "Races handy and a little keen, in the front half of the field.",
    trip: "any",
    tripNote: "its start is the problem, not the company",
    quirk: "Clumsy out of the stalls: often gives away a length at the start.",
    blurb:
      "Willing, a bit awkward, never knows when it's beaten. Tumble gets in a muddle early, sorts itself out by halfway and keeps on gamely; the trouble is that everyone else keeps on too.",
  }),
  "dak-nova": run({
    id: "dak-nova",
    style: "front",
    races: "Takes the lead at a strong, even pace and keeps pressing.",
    trip: "any",
    tripNote: "quick enough to lead in any field and tough enough to stay there",
    quirk: "Comes again when headed: doesn't stop just because something has gone past.",
    blurb:
      "The best of the front-runners. Nova doesn't sprint and stop like the others: it sets a tempo that hurts and keeps it up. To beat it you have to go past it, and it doesn't like being passed.",
  }),
  "dak-sable": run({
    id: "dak-sable",
    style: "stalker",
    races: "Tracks the leaders and pounces at the top of the straight.",
    trip: "small",
    tripNote: "tactical races suit its quick change of gear",
    quirk: "Idles once it hits the front, so it likes to get there late.",
    blurb:
      "Smooth, dark and economical. Sable travels best of all just behind the leader, then glides past at the key moment, often winning a race before anyone has noticed it was in it.",
  }),
  "dak-ember": run({
    id: "dak-ember",
    style: "front",
    races: "Goes forward and tries to slow the pace down in front.",
    trip: "small",
    tripNote: "an uncontested lead is everything, and small fields give it one",
    quirk: "Fades if pressed early; a different animal when left alone.",
    blurb:
      "A clever little front-runner. Ember doesn't go flat out: it leads at its own speed and saves something for the straight. Give it an easy lead and it takes some catching; hassle it and it burns out.",
  }),
  "dak-juniper": run({
    id: "dak-juniper",
    style: "closer",
    races: "Drops in behind, stays patient and saves itself for one late run.",
    trip: "big",
    tripNote: "a big field gives it cover to sit in until the moment comes",
    quirk: "Its run is short and sharp: go too soon and it flattens out.",
    blurb:
      "Patient and a touch moody. Juniper has one burst in it, and the whole race is about saving it for the last furlong. Get the timing right and it flies; get it wrong and it's a non-event.",
  }),
  "dak-thistle": run({
    id: "dak-thistle",
    style: "stalker",
    races: "Handy and prominent, on the outside of the leaders with room to breathe.",
    trip: "small",
    tripNote: "gets crowded in big fields and sulks",
    quirk: "Hates being crowded: fights anything that comes alongside.",
    blurb:
      "Tough, stubborn, not quite quick enough. Thistle will be in the front half of the field every time and will fight anything that comes alongside; it's the ones that go straight past that it has no answer to.",
  }),
  "dak-cinder": run({
    id: "dak-cinder",
    style: "closer",
    races: "Sits in the back half, then produces the strongest finishing burst in the stable.",
    trip: "big",
    tripNote: "a strong pace and a big field set the race up for its finish",
    quirk: "Slow to warm up: often detached early, which looks worse than it is.",
    blurb:
      "Smoulders for two laps, catches fire in the third. Cinder is the closer the others fear: the further back it is turning in, the more dramatic the finish. It needs a clear run, but given one it's the best finisher here.",
  }),
  "dak-marlow": run({
    id: "dak-marlow",
    style: "stalker",
    races: "Sits mid-pack and picks off tiring runners one at a time.",
    trip: "any",
    tripNote: "its stamina tells whatever the size of the field",
    quirk: "Keeps galloping when the others stop; never quickens, never slows.",
    blurb:
      "A grinder. Marlow never looks like winning until suddenly it does, simply by not slowing down. Not flashy, but a race run at a true pace brings its stamina into play.",
  }),
  "dak-talon": run({
    id: "dak-talon",
    style: "front",
    races: "Pings out with sharp early speed and likes to dominate from the front.",
    trip: "small",
    tripNote: "fewer runners, fewer rivals for the lead",
    quirk: "Grimly hard to pass once something comes alongside.",
    blurb:
      "Aggressive and competitive, a fighter in a race. Talon goes forward and refuses to give it up; when another front-runner comes at it, you get the best scrap of the afternoon.",
  }),
  "dak-wren": run({
    id: "dak-wren",
    style: "closer",
    races: "Small, light and patient: slips through the gaps late.",
    trip: "big",
    tripNote: "plenty of runners means plenty of gaps to slip through",
    quirk: "Drops away if it gets knocked about in the early scrimmage.",
    blurb:
      "The smallest runner in the stable and the bravest. Wren gets shuffled back early, keeps out of trouble and darts into whatever gap opens late. It doesn't win often, but when it does, nobody sees it coming.",
  }),
  "dak-dusk": run({
    id: "dak-dusk",
    style: "front",
    races: "Leads or races right up with the pace, then hangs on.",
    trip: "small",
    tripNote: "the fewer closers behind it, the longer its speed lasts",
    quirk: "Sharpest in the first lap, weakest in the last half-furlong.",
    blurb:
      "Quick, light on its feet and short of stamina. Dusk will be in front at the end of the first lap more often than not; the question every time is how much it has left when the closers arrive.",
  }),
  "dak-saffron": run({
    id: "dak-saffron",
    style: "stalker",
    races: "Races prominently and kicks for home early off the turn.",
    trip: "small",
    tripNote: "in a small field its early kick is hard to peg back",
    quirk: "Goes for home too soon: catches the leaders and sometimes gets caught back.",
    blurb:
      "Bright, keen and in a hurry. Saffron likes to strike first, sitting handy and making its move before anyone else is ready. It works in small fields; in big ones the closers often have the last word.",
  }),
  "dak-brindle": run({
    id: "dak-brindle",
    style: "closer",
    races: "Drops out, then sweeps round the field wide on the home turn.",
    trip: "big",
    tripNote: "wants a big field and a fast pace to run into",
    quirk: "A slow, muddling pace blunts its finish.",
    blurb:
      "Big, rangy, built for a long run. Brindle takes a while to get rolling and covers every inch of ground going round them, but once in full stride it eats up the straight. It wants the leaders to go too fast.",
  }),
};

/** a running style in words */
export const RUN_STYLE_LABEL: Readonly<Record<RunStyle, string>> = { front: "front-runner", stalker: "stalker", closer: "closer" };

export const fighterProfile = (id: string): FighterProfile | null => FIGHTERS[id] ?? null;
export const runnerProfile = (id: string): RunnerProfile | null => RUNNERS[id] ?? null;

/**
 * The style word for a contestant's pick card: a Chog fighter's profile style, a v4 Derby
 * entrant's running style (pass `entrant.style`); null when there is no real one (a v3 Derby
 * round, Moncock), so the card can keep its old flavour word.
 */
export function styleLabel(id: string, style?: RunStyle): string | null {
  if (style) return RUN_STYLE_LABEL[style];
  return FIGHTERS[id]?.style ?? null;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
