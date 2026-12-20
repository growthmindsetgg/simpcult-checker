/*
 * Moncock Fight's boxing-booth lines, by pool: the same fight engine as Chog (fight.ts), a different sport on the microphone.
 *
 * The lines come from the commentary research's phrase bank
 * (.claude/skills/live-commentary/references/phrasebank.json, the source of truth: a line added
 * here goes there too). Each pool lists its lines by the tier they were written for: 0 steady,
 * 1 lifted, 2 surge, 3 peak. The dealer (core.ts) deals a moment from the lines of its own tier
 * first, and widens to the nearest tier when that tier has fewer than
 * COMMENTARY.intensity.minTierLines lines left that fit (config.ts).
 *
 * Placeholders as fightLines.ts, plus {score} the booth's own card ("one round to none", "one
 * round apiece"), {nj} jabs landed this round, {pa} accuracy ("sixty percent").
 *
 * House style: a professional boxing broadcast from the pit. Crisp and technical, full stops in
 * the run of play; it lifts to exclamations on big shots, knockdowns, the last round and late
 * drama. Never a Chog line here, and "the pit", "the sand" for the ring and the canvas. Left out
 * of the bank's Moncock lines: "Down goes {b}!" (it echoes a famous call), "{a} is throwing less
 * but landing {pa}." (the slot doesn't check who throws less), and the body, rail and decision
 * pools (the script has no target or position facts, and every fight ends by knockout).
 */
import type { BlowKind } from "../engine";
import { tiered, type Bank } from "./core";

/** the boxing booth's punch words (a slam is the leaping, wing-flapping overhand) */
export const BOXING_SHOTS: Readonly<Record<BlowKind, readonly string[]>> = {
  jab: ["a crisp jab", "a stiff jab", "a long jab", "a snapping jab", "a jab down the middle", "a lead jab"],
  hook: ["a short hook", "a whipping hook", "a compact hook", "a chopping hook", "a looping hook", "a hook around the guard"],
  kick: ["a leaping kick", "a flying kick", "a hopping kick", "a jumping kick", "a scything kick"],
  slam: ["a leaping overhand", "a flying overhand", "an overhand from the air", "a double-gloved hammer", "a crashing overhand"],
};
export const BOXING_KIND_WORD: Readonly<Record<BlowKind, string>> = { jab: "jab", hook: "hook", kick: "kick", slam: "overhand" };

export const BOXING_BANK: Bank = {
  intro: {
    1: [
      "{red} against {blue}. Three rounds.",
      "Red corner, {red}. Blue corner, {blue}.",
      "{red} versus {blue}, in the pit.",
      "Our main event: {red} versus {blue}.",
      "{red} in the red, {blue} in the blue.",
      "Styles clash: {red} and {blue}.",
      "Instructions given to {red} and {blue}.",
      "Two fighters: {red} and {blue}.",
      "{red} and {blue} touch gloves.",
    ],
    2: ["A roaring pit for {red} and {blue}!"],
  },
  "intro.fav": {
    0: [
      "{fav} is the favourite, but {dog} has the tools to trouble anyone.",
      "The betting likes {fav}. {dog} will need to get inside.",
      "{fav} comes in favoured. {dog} has to make this ugly.",
      "{fav} is expected to box and move. {dog} has to cut off the pit.",
      "The money says {fav}. {dog} has other plans.",
    ],
    1: ["{dog} is the underdog, with a puncher's chance."],
  },
  "round.first": {
    1: [
      "Round one, {col}. Here we go.",
      "And we're under way, {col}.",
      "Round one. Here we go.",
      "There's the opening bell.",
      "And we're under way. Round one.",
      "Round one. Let's see who claims the centre.",
      "Seconds out. Round one.",
      "Opening round. Patience will be a virtue here.",
      "The bell sounds for round one.",
      "Round one is under way. Feeling-out time.",
      "Round one, and the pit holds its breath.",
      "Here we go, round one of three.",
    ],
  },
  "round.mid": {
    0: [
      "Round {round} is under way.",
      "Round {round} begins. Plenty still to fight for.",
      "The bell goes, round {round}.",
    ],
    1: [
      "Round {round}.",
      "Seconds out, round {round}.",
      "The bell for round {round}. Time for adjustments.",
      "Back to the centre for round {round}.",
      "Round {round}, and the pace should pick up now.",
      "Here's round {round}. The middle round, often the pivotal one.",
      "Round {round}. Let's see what the corners said.",
    ],
  },
  "round.last": {
    1: [
      "Here's the bell for the last round.",
      "The last round. The championship round.",
    ],
    2: [
      "The third and final round! This is where it's decided!",
      "Final round! Everything they have left, now!",
      "Round {round}, the final round! Dig deep!",
      "Last round. Who wants it more?",
      "The final round! One of these two has to take it!",
      "Round {round}! No tomorrow!",
      "Final round in the pit! Hearts and lungs now!",
      "Here we go, the final round, and it's wide open!",
    ],
  },
  feel: {
    0: [
      "Both measuring the distance.",
      "{a} takes the centre of the pit.",
      "{a} feints, and {b} doesn't bite.",
      "Patient work. Neither wants to over-commit.",
      "{a} is cutting off the pit, {b} circling away.",
      "Good footwork from {b}, staying out of range.",
      "{a} is controlling the distance here.",
      "This is a chess match at the moment.",
      "{b} is happy to counter. {a} has to lead.",
      "A tactical spell, lots of feints.",
      "{a} walking forward, {b} on the back foot.",
      "Both fighters looking for the counter.",
    ],
  },
  "feel.early": {
    0: [
      "Feeling-out process in the opening minute.",
      "Both establishing range early.",
      "{a} showing the jab, {b} reading it.",
      "Early days. Nobody wants to over-commit.",
      "Patient start from both corners.",
      "{a} is first to claim the centre.",
    ],
  },
  "feel.late": {
    0: [
      "Both fighters taking a breath.",
      "A lull. Both corners will want more urgency.",
      "{a} resetting, {b} following.",
      "They circle. The pace has dropped.",
      "Tired legs now, both looking for one big shot.",
    ],
    1: ["A quiet spell, but not for long."],
  },
  big: {
    1: ["{Shot}! {a} has some pop in those gloves."],
    2: [
      "Good shot! {Shot} from {a}.",
      "Oh, {shot} from {a}! That landed clean!",
      "{a} lands {shot}, and {b} felt that one!",
      "Beautiful! {Shot} from {a}, right down the middle!",
      "{a} times {b} with {shot}!",
      "That's a statement shot from {a}!",
      "{b} walked straight onto {shot}!",
      "Crisp! {Shot} from {a}, and the head snaps back!",
      "{a} sits down on {shot}!",
      "Flush! {a} with {shot}!",
      "{a} catches {b} coming in with {shot}!",
      "What a punch from {a}! {Shot}, perfectly timed!",
      "Ooh! {b} will feel that one tomorrow. {Shot} from {a}!",
    ],
  },
  combo: {
    1: [
      "{a} with a {n}-punch combination.",
      "{a} works a {n}-punch combination. Textbook.",
      "Combination punching from {a}, {n} landed.",
      "{a} finishes with a flourish, {n} shots in all.",
      "That's sharp combination work from {a}, {n} landed.",
    ],
    2: [
      "Lovely combination from {a}, {n} clean shots!",
      "{a} puts {n} together, and they all land!",
      "{N} unanswered from {a}!",
      "{a} lets the hands go, {n} in a row!",
      "{a} goes to work! {N} shots, beautifully thrown!",
      "Hands in bunches from {a}! {N} landed!",
      "{a} doubles down! {N} shots, and {b} has no answer!",
    ],
  },
  land: {
    0: [
      "{a} lands {shot}.",
      "Nice {kind} from {a}.",
      "{a} scores with {shot}.",
      "Good {kind} by {a}. That will catch the judges' eye.",
      "{a} finds the target with {shot}.",
      "{Shot} gets through for {a}.",
      "{b} takes {shot}.",
      "Clean {kind} from {a}.",
      "{a} keeps it simple. {Shot}, and out.",
      "Point scored: {shot} from {a}.",
      "Neat work. {a} lands {shot} and moves.",
      "{a} touches {b} with {shot}.",
    ],
  },
  slip: {
    0: [
      "{a} slips the {kind}. Lovely head movement.",
      "{b} throws, and {a} isn't there.",
      "{a} rolls under the {kind}.",
      "Good defence from {a}, {b} hits nothing.",
      "{a} makes {b} miss.",
      "{a} sways out of range of the {kind}.",
      "{a} pulls back from the {kind}, and {b} falls short.",
      "That's educated defence from {a}.",
      "Read it all the way! {a} slips the {kind} with ease.",
    ],
    1: ["Sharp reflexes from {a}. Slips it."],
  },
  whiff: {
    0: [
      "Missed! The {kind} from {a} finds nothing.",
      "{a} loads up on the {kind} and misses.",
      "Big {kind} from {a}, and nothing there.",
      "{a} overreaches with the {kind}. Off balance.",
      "{a} telegraphs the {kind}, and {b} sees it coming.",
      "Wild {kind} from {a}, and well wide.",
      "Badly missed by {a}, and that costs energy.",
      "{a} is reaching with the {kind}, missing by a distance.",
      "{b} reads the {kind}, and {a} hits nothing but air.",
      "Short again! {a} lunges with the {kind} and misses.",
    ],
    1: ["{a} swings and misses. Careless!"],
  },
  block: {
    0: [
      "Blocked. {b} gets nothing off the {kind}.",
      "{a} takes the {kind} on the gloves.",
      "{b} throws the {kind}, and {a} blocks it.",
      "Tight guard from {a}. Nothing through.",
      "{a} picks off the {kind} with the gloves.",
      "Good defence. {a} catches it on the arms.",
      "{a} sees the {kind} early and covers up.",
      "{a} rolls with the {kind}. Very little damage.",
    ],
  },
  clinch: {
    0: [
      "{a} ties up {b}.",
      "They clinch. The referee is in quickly.",
      "{a} holds. Smart, buying a few seconds.",
      "In close, and {a} smothers the work.",
      "{a} clinches, and the referee calls break.",
      "{a} leans on {b} in the clinch, making {b} carry the weight.",
      "Clinch. {a} spoiling the rhythm.",
      "{a} grabs and holds. The referee steps in.",
      "{a} ties up the arms. The referee waits.",
      "Chest to chest, {a} doing the holding.",
    ],
  },
  "clinch.long": {
    0: [
      "Too much holding, and the crowd lets them know.",
      "The referee wants them working. So does the crowd.",
      "Lots of holding here. Not pretty.",
      "This clinch goes on and on. The fans are not happy.",
    ],
    1: [
      "Long clinch, and the boos start.",
      "Break! The pit is getting restless.",
    ],
  },
  taunt: {
    1: [
      "Head back, and {a} crows!",
      "{a} crows at {b}! Supreme confidence.",
      "{a} puffs out the chest and crows to the crowd!",
      "A crow from {a}! The pit loves it!",
      "Showboating now from {a}! Risky against {b}.",
      "{a} drops the hands and crows. Bold.",
      "Look at the strut! {a} crowing across the pit!",
      "Listen to that! {a} crows, a message to {b}!",
      "{a} flaps the wings and crows! Pure theatre.",
      "{a} crows at the crowd. {b} is not amused.",
    ],
  },
  control: {
    1: [
      "The pit can feel it. {a} is taking the exchanges now.",
      "{a} is dictating everything now, distance and pace.",
      "{a} is in command. {b} is on the back foot.",
      "{a} is putting rounds in the bank here.",
    ],
    2: [
      "Here we go! {a} is taking control of this fight!",
      "Ring generalship from {a}! {b} is following, not leading.",
      "{a} has found the range! {b} has no answer yet!",
      "Momentum with {a}! {b} needs to change something!",
      "Beautiful boxing from {a}! {b} can't get set!",
      "{a} has taken over! The jab, the power, the lot!",
      "This is a shift. {a} is in charge now!",
      "{a} is walking {b} down! Hands flying!",
      "{a} has solved the puzzle! {b} is in trouble!",
    ],
  },
  hurt: {
    2: [
      "{a} is hurt!",
      "The legs have gone on {a}! {b} senses it!",
      "{a} is in trouble! Needs to hold!",
      "{a} is wobbled! Can {a} survive this?",
      "{a} is on unsteady legs, and {b} is coming!",
      "That hurt {a}! The legs dipped!",
      "{a} is hanging on, {b} chasing the finish!",
      "{a} is badly shaken! The referee is watching closely!",
      "The pit is up! {a} is trying to clear the head!",
      "Big trouble for {a}! {b} is pressing!",
    ],
  },
  stats: {
    0: [
      "Loud in the pit! {La} landed for {a}, {lb} for {b}.",
      "The judges will have noted this. {a} has landed {la}, {b} {lb}.",
      "The pit is loving this. {La} landed for {a}, {lb} for {b}.",
      "{a} on {la}, {b} on {lb}, and the pit wants more.",
      "On our count, {la} clean punches for {a}, {lb} for {b}.",
      "Listen to the pit! {a} has landed {la}, {b} {lb}.",
      "Plenty to talk about. {a} {la} landed, {b} {lb}.",
      "What a pace! {La} clean punches for {a}, {lb} for {b}.",
    ],
  },
  jab: {
    0: [
      "The jab is working for {a}.",
      "Pop, pop, pop! {a} has landed {nj} jabs this round.",
      "That's {nj} jabs for {a}. {b} can't get past it.",
      "The jab of {a} is in the face of {b} all round.",
      "{a} is piling up jabs. The judges love that.",
    ],
    1: ["The jab, the jab, the jab! {a} is running this fight off it."],
  },
  accuracy: {
    0: [
      "{Pa} of everything {a} throws is landing. Sharp, sharp work.",
      "What accuracy from {a}! {Pa} on target.",
      "Efficient from {a}, {pa} on target. The judges will like that.",
      "{a} is landing at {pa}. That's sharp.",
      "That's the difference right there: {a} landing {pa}.",
    ],
  },
  tenSecs: {
    0: [
      "Ten seconds left in round {round}.",
      "There's the ten-second warning.",
      "Into the last ten seconds of the round.",
    ],
    1: [
      "Ten seconds. A late flurry could steal the round.",
      "Ten seconds to go. Close the round strong.",
      "Ten seconds. The judges remember the last thing they see.",
    ],
  },
  down: {
    3: [
      "{b} is down! {a} with {shot}!",
      "Knockdown! {a} drops {b}!",
      "{a} puts {b} on the sand!",
      "{b} is on the floor! What a shot!",
      "{Shot}, and {b} goes down!",
      "Down! {b} is down! {a} to a neutral corner!",
      "{a} floors {b}! Huge swing on the cards!",
      "Oh! {b} is down, and the pit erupts!",
      "{a} lands {shot}, and {b} sits down!",
      "Knockdown! {b} touched down from {shot}!",
    ],
  },
  "down.again": {
    3: [
      "{b} is down for the {downs} time!",
      "Down again! That's the {downs} knockdown for {b}!",
      "{a} drops {b} a {downs} time!",
      "{b} is down again! {Shot} from {a}!",
      "Again! {b} is on the sand for the {downs} time!",
      "{b} goes down again! The referee is looking hard at this!",
    ],
  },
  count: {
    1: ["{a} needs to use the count here."],
    2: [
      "{a} on one knee, taking the count!",
      "{a} is listening to the count!",
      "The referee is counting over {a}!",
      "{a} looks to the corner. The count goes on!",
      "{a} is trying to beat this count!",
      "Taking the count!",
      "The referee counts!",
      "The count is on!",
      "{a} takes the count!",
      "Count's on!",
      "Counting now!",
      "Referee counting!",
    ],
  },
  up: {
    2: [
      "{a} is up at {count}!",
      "{a} beats the count! Up at {count}!",
      "Up at {count}! The referee takes a good look.",
      "{a} rises at {count}. Can {a} see out the round?",
      "Up at {count}, and {a} nods to the referee! Fight on!",
      "On the feet at {count}! {a} is brave!",
      "{a} gets up at {count}! But the legs look heavy.",
      "Up at {count}! {a} wants to fight on!",
      "{a} is up at {count}, and we go again!",
      "At {count}, {a} is back up!",
      "{a}, up at {count}!",
      "Up at {count}!",
    ],
  },
  "roundEnd.kd": {
    1: [
      "Bell. A ten-eight round for {a}.",
      "Round {round}. The knockdown makes it {a}'s.",
      "Bell. {a}'s round. {b} was down.",
      "A big round for {a}, with a knockdown.",
      "A clear round for {a}, knockdown included.",
      "Bell. {a}'s round, and a two-point swing.",
      "Round {round} to {a}. The knockdown seals it.",
    ],
  },
  "roundEnd.big": {
    0: [
      "Big round for {a}, {la} landed to {lb}.",
      "Bell. A wide round for {a}.",
    ],
    1: [
      "Bell. A clear round for {a}.",
      "That round was all {a}.",
      "Round {round} to {a}, no argument.",
      "Bell. {a} won that round comfortably.",
      "A dominant round for {a}.",
    ],
  },
  "roundEnd.edge": {
    0: [
      "Bell. Close, but {a} edged it.",
      "Slightly {a}'s round, I think.",
      "Round {round} to {a}, but only just.",
      "Bell. {a} nicked it, cleaner work.",
      "Close round. The cleaner shots were {a}'s.",
      "Bell. I'd give it to {a}, narrowly.",
      "A swing round, leaning {a}.",
    ],
  },
  "roundEnd.even": {
    0: [
      "Bell. That's a hard round to score.",
      "End of round {round}, too close to call.",
      "Bell. Could go either way on the cards.",
      "Round {round} done. Even, to my eye.",
      "A swing round. The judges will be split.",
      "Bell. Honours even in round {round}.",
      "That's the round. Nothing between them.",
    ],
  },
  card: {
    0: [
      "On my card, {a} leads {score}.",
      "I have it {score} for {a}.",
      "Unofficially, {a} is up {score}.",
      "Our scorecard: {a}, {score}.",
    ],
    1: [
      "{a} leads {score} on our card. {b} needs this round.",
      "{b} is down {score} on my card. Time to gamble.",
    ],
  },
  "card.level": {
    0: [
      "On my card, it's {score}.",
      "I have it all square, {score}.",
      "It's even on the unofficial card.",
      "Too close to separate on my card.",
    ],
    1: [
      "Level on our card, {score}. Everything to fight for.",
      "All square on my card. Somebody has to take over.",
    ],
  },
  ko: {
    3: [
      "{b} is down!",
      "{b} crumples!",
      "Flat on the sand!",
      "Down! {b}! Down!",
      "{b} is down, and this looks serious!",
      "{Shot}! {b} goes down hard!",
      "{a} lands {shot}! {b} is flat on the sand!",
      "Oh! {b} is down! The count begins!",
      "What a shot! {b} is down!",
      "{b} drops! Can {b} beat the count?",
      "{a} with {shot}, and {b} is in big trouble!",
    ],
  },
  winner: {
    3: [
      "That's it! {a} by knockout, round {round}!",
      "Ten! It's over! {a} wins by knockout!",
      "{b} can't beat the count! {a} is the winner!",
      "The referee counts ten! {a} by knockout!",
      "It's all over in round {round}! {a} stops {b}!",
      "Ten, and out! {a} wins it!",
      "And that's the fight! {a} by knockout!",
      "Counted out! {a} has done it!",
      "{a} wins! What a finish in round {round}!",
      "It's over! A knockout win for {a}!",
      "The count reaches ten! {a} takes it!",
    ],
  },
  replay: {
    0: [
      "Look at the timing. {a} was waiting for that.",
      "That's the punch. {Shot}, perfectly placed.",
    ],
    1: [
      "Let's look at that again.",
      "Here's the replay. Watch the setup.",
      "Watch {a} set that up. Then {shot}.",
      "In slow motion: {shot}, right on the button.",
      "The replay shows it: {b} never saw {shot} coming.",
      "Watch {b} drop the guard, and {a} lets {shot} go.",
    ],
  },
  "verdict.comeback": {
    1: [
      "Up off the floor, {a} wins it.",
      "Knocked down early, and {a} came back to win.",
      "Off the sand to win. Heart from {a}.",
      "{a} weathered the storm and found the finish.",
    ],
    2: [
      "What a comeback from {a}! Down, then dominant.",
      "From the floor to the knockout! Remarkable, {a}!",
    ],
  },
  "verdict.dominant": {
    1: [
      "A masterclass from {a}! {La} landed to {lb}.",
      "{a} controlled it from the opening bell.",
      "Too good tonight! {La} to {lb} for {a}.",
      "A dominant display from {a}.",
      "Clinical. {a} gave {b} nothing.",
      "{a} out-boxed {b} at every turn.",
    ],
  },
  "verdict.war": {
    1: [
      "A proper slugfest, and {a} survived it.",
      "Toe to toe for three rounds. {a} prevails.",
    ],
    2: [
      "Both down, and {a} came through!",
      "A war in the pit! {a} wins it!",
      "Both tasted sand, and {a} had the final say!",
      "What a fight! The pit salutes {a}!",
    ],
  },
  verdict: {
    1: [
      "{a} gets the win, on {la} clean punches!",
      "{a} wins, and deservedly so.",
      "A fine performance from {a}.",
      "Hands raised! The pit roars for {a}!",
      "{a} did the business tonight.",
      "Job done for {a}.",
    ],
  },
  "colour.land": {
    0: [
      "Good shot.",
      "Nicely placed.",
      "That'll register.",
      "Well placed, {pbp}.",
      "Tidy work from {a}.",
      "{a} picks that one well.",
      "Sensible punch.",
    ],
  },
  "colour.defence": {
    0: [
      "Good defence.",
      "Nice head movement.",
      "Well read.",
      "Slipped nicely.",
      "Nothing there.",
      "Good feet, {pbp}.",
    ],
  },
  "colour.clock": {
    0: [
      "Ten seconds. Finish well.",
      "Close the round well.",
      "Last ten. Make it count.",
      "Bank the round now.",
      "Finish the round strongly, {pbp}.",
    ],
  },
  boost: {
    1: [
      "The pit has come alive for {a}, {pbp}.",
      "The crowd in the pit is behind {a}.",
      "A boost for {a}. The supporters are making noise.",
      "{a} has the backing of the pit now.",
      "The {a} supporters are in good voice, {pbp}.",
      "There's the boost for {a}. What an atmosphere.",
      "The pit lights up for {a}. The crowd wants more.",
      "The supporters have spoken. {a} is glowing.",
      "That's a lot of noise for {a}.",
      "A proper roar for {a} there.",
      "The pit is on its feet for {a}.",
      "Plenty of support for {a} tonight, {pbp}.",
      "Hear that, {pbp}? That's all for {a}.",
    ],
  },
  throw: {
    0: [
      "How's it scoring, {col}?",
      "{Col}, who's doing the better work?",
      "{Col}, what's the picture?",
      "{Col}, who's controlling this?",
      "{Col}, how are the cards looking?",
      "Talk us through it, {col}.",
      "{Col}, where's the edge?",
      "What's catching the eye, {col}?",
      "{Col}, is anybody pulling ahead?",
    ],
  },
  "colour.read": {
    0: [
      "{a}, for me.",
      "{a}, narrowly.",
      "{a}. The cleaner work.",
      "It's {a}, {pbp}.",
      "{a}, {pbp}. The cleaner work, the better feet.",
      "I'd give the edge to {a}. More accurate, more patient.",
      "{a} is boxing the better fight so far.",
      "{a} has been more effective. {b} needs to let the hands go.",
      "It's {a} on my card. Steady, sensible work.",
      "{a}. Simple as that. Better shot selection.",
      "{a} is in charge of the range, {pbp}.",
      "The better work is coming from {a}. Not by much.",
    ],
  },
  "colour.read.level": {
    0: [
      "Level, I'd say.",
      "Even, {pbp}.",
      "Too close to split.",
      "Too close to split, {pbp}. Genuinely level.",
      "Nothing between them. A proper contest.",
      "Even, I'd say. One good spell takes it.",
      "I can't separate them yet.",
      "It's level. The next clean shot gets the edge.",
      "Honestly? It's anybody's.",
    ],
  },
  "colour.lull": {
    0: [
      "Very tactical. Both are respecting the power.",
      "It's a thinking fight at the moment, {pbp}.",
      "Feet, feints, and patience. Proper boxing.",
      "The pit has gone quiet. Everyone's waiting.",
      "Neither wants to lead. That suits a counter-puncher.",
      "This is where the fitness work pays off.",
      "Lots of feinting, very little committing.",
      "Good discipline from both corners.",
      "They're reading each other now. Very cagey.",
      "One clean shot changes the shape of this fight.",
      "Fights like this are decided in the small moments.",
      "Both are working behind the guard, waiting.",
    ],
  },
  "colour.spec": {
    0: [
      "{a} brings the {spec} style, {pbp}. It shows.",
      "That's the {spec} in {a}. Very disciplined.",
      "{a} is a true {spec}, and it's on show tonight.",
      "Classic {spec} work from {a}.",
      "{b} has to solve the {spec} style of {a}.",
      "{a} is boxing exactly to type. Pure {spec}.",
    ],
  },
  "colour.big": {
    0: [
      "Good shot.",
      "Lovely punch.",
      "Clean.",
      "That landed, {pbp}.",
      "Short and straight. That's why it landed.",
      "That's the shot {a} has been setting up, {pbp}.",
      "{b} felt that one. The legs dipped.",
      "Textbook. Feet set, and right through the target.",
      "{b} has to respect that power now.",
      "Perfect timing. {b} was caught coming in.",
      "That's experience, {pbp}. {a} waited for it.",
      "Good punch. {a} turned the shoulder over on that.",
      "{b} dropped the hands for a moment, and paid for it.",
      "That one will register on the cards.",
    ],
  },
  "colour.combo": {
    0: [
      "Nice work.",
      "Lovely hands.",
      "Tidy.",
      "Lovely combination. In and out, nicely done.",
      "{a} is starting to put punches together, {pbp}.",
      "That's the variety {a} needs.",
      "Good hands. {b} is having to cover up.",
      "Fluent from {a}. That's the work of a proper boxer.",
      "Busy and accurate. Then gone.",
      "{a} is finding the rhythm now.",
      "That's what the corner has been asking for, {pbp}.",
    ],
  },
  "colour.control": {
    0: [
      "{a} is in charge.",
      "Composed stuff from {a}.",
      "Lovely distance control from {a} now.",
      "That's ring generalship, {pbp}. {a} is running this.",
      "{b} has to find a way inside. Nothing is working at range.",
      "{a} has settled into this fight. Very composed.",
      "{a} is setting the pace, and {b} is following.",
      "{b} needs to change something before this gets away.",
      "{a} is boxing smart. Hit, and don't get hit.",
      "Patient pressure from {a}. {b} is running out of ideas.",
    ],
  },
  "colour.hurt": {
    1: [
      "Danger for {a} now.",
      "Hurt. Tie up now.",
      "Trouble for {a}.",
      "{a} has to hold now. Smother everything.",
      "That's a dangerous moment for {a}, {pbp}.",
      "{a} needs to clear the head. Clinch, move, survive.",
      "{b} has to be patient here. No wild swings.",
      "This is the test for {a}, {pbp}.",
      "{a} knows the danger here.",
    ],
  },
  "colour.up": {
    1: [
      "Gutsy.",
      "Good recovery.",
      "Resilient stuff.",
      "Brave.",
      "Tough customer.",
      "Brave, but hurt.",
      "{a} beat the count, but those legs aren't right.",
      "Now we find out what {a} is made of, {pbp}.",
      "{b} can't get careless now. Measured pressure.",
      "Brave from {a}. The question is what's left.",
      "{a} is up. The referee takes a long look.",
      "Good recovery. {a} needs to tie up and buy time.",
    ],
  },
  "colour.round.kd": {
    0: [
      "A ten-eight round for {a}, {pbp}. That knockdown is gold.",
      "{b} needs this rest. Badly.",
      "The knockdown makes it {a}'s round, no argument.",
      "{b} has to reset in the corner. That was a hard round.",
      "{a} has the big round in the bank now.",
      "That changes the shape of the fight, {pbp}.",
    ],
  },
  "colour.round.edge": {
    0: [
      "I had that one for {a}. Cleaner work throughout.",
      "{a} edges it. The better punches, the better feet.",
      "Close, but {a} did the cleaner work, {pbp}.",
      "{b} needs more output in the next.",
      "A good, professional round from {a}.",
      "That's {a}'s round on my card.",
      "{a} won that round with the cleaner work.",
    ],
  },
  "colour.round.even": {
    0: [
      "Very hard to split them, {pbp}. I had it even.",
      "Could go either way, that one.",
      "Nothing in it. Both had good spells.",
      "Even round. The next one could decide a lot.",
      "Honestly, I couldn't separate them.",
      "A round for the purists. Very little between them.",
    ],
  },
  "colour.taunt": {
    0: [
      "Cheeky.",
      "Bit of theatre.",
      "A bit of showboating there. The crowd enjoys it.",
      "{a} is feeling confident, {pbp}.",
      "Careful. That's exactly how boxers get caught.",
      "{a} is trying to get inside the head of {b}.",
      "The crow from {a}! Pure theatre.",
      "That'll annoy {b}.",
    ],
  },
  "pick.ahead": {
    1: [
      "Your pick {p} is ahead on the punch stats, {pl} to {ol}.",
      "Your pick {p} is doing the cleaner work.",
      "Good signs for your pick {p}, out-landing {b}.",
      "Your pick {p} is boxing well.",
      "Your pick {p} is in control of the distance.",
      "Your pick {p}, {pl} landed to {ol}. Looking good.",
    ],
  },
  "pick.behind": {
    1: [
      "Your pick {p} is behind, {pl} landed to {ol}.",
      "Your pick {p} needs to let the hands go.",
      "Your pick {p} is being out-worked by {b}.",
      "Come on, {p}! Your pick needs a big round.",
      "Your pick {p} has to close the distance.",
      "Your pick {p} trails, {pl} to {ol}. Time for adjustments.",
    ],
  },
  "pick.level": {
    0: [
      "Your pick {p} is level, {pl} landed to {ol}.",
      "Close fight for your pick {p}.",
      "Nothing in it for your pick {p} so far.",
    ],
    1: [
      "Your pick {p} is matching {b} punch for punch.",
      "Your pick {p} is right in this one.",
      "Your pick {p}, {pl} to {ol}. All to fight for.",
    ],
  },
  "pick.won": {
    2: [
      "Your pick {p} wins it! Great call!",
      "Your pick {p} gets the win.",
      "That's a winner for you, {p}!",
      "Your pick {p} is the last one standing!",
      "Your pick {p} delivers!",
      "Well read! Your pick {p} wins!",
    ],
  },
  "pick.lost": {
    0: [
      "Not your night. Your pick {p} came up short.",
      "Your pick {p} gave it everything.",
      "Hard luck. Your pick {p} was stopped.",
      "Your pick {p} fought bravely.",
      "Your pick {p} lost this one.",
      "Your pick {p} went out on the shield.",
    ],
  },
};

export const { lines: BOXING_LINES, tiers: BOXING_TIERS } = tiered(BOXING_BANK);
