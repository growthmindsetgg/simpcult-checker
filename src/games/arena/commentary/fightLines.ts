/*
 * Chog Fight's fight-night lines, by pool (the boxing booth's are boxingLines.ts).
 *
 * The lines come from the commentary research's phrase bank
 * (.claude/skills/live-commentary/references/phrasebank.json, the source of truth: a line added
 * here goes there too). Each pool lists its lines by the tier they were written for: 0 steady,
 * 1 lifted, 2 surge, 3 peak. The dealer (core.ts) deals a moment from the lines of its own tier
 * first, and widens to the nearest tier when that tier has fewer than
 * COMMENTARY.intensity.minTierLines lines left that fit (config.ts).
 *
 * Placeholders: {a} the fighter the line is about (the one landing, in control, getting up,
 * hurt…), {b} the other one, {red}/{blue} the corners, {fav}/{dog} the favourite and the underdog,
 * {shot} the blow as a phrase with its article ("a heavy hook"), {kind} the blow's plain name
 * ("hook"), {n} a count of shots, {round} the round in words, {count} the referee's count,
 * {downs} which knockdown it is for {b} ("second"), {la}/{lb} strikes landed, {p} the viewer's
 * pick and {pl}/{ol} its landed and its opponent's. A capital ({Shot}) capitalises the value.
 * Chog Fight v3 (wrestling, the pin, the judges): {move} a takedown, throw or flying move with
 * its article ("a suplex", MOVES), {score} a judge's card, high score first and in words
 * ("twenty-nine, twenty-eight": never whose it is, so the cards don't give the decision away).
 * In the near-fall pools {a} is the one kicking out; in stuffed, the one stuffing the shot.
 *
 * House style: fight night, larger than life; never say who wins before the knockout lands (v3:
 * the knockout, the pin's three or the hand raise); the suspense before the raise never says
 * "winner" or names anyone; never a fighter's name as an ordinary word (see the commentary test).
 */
import type { BlowKind, FlyingKind, TakedownKind } from "../engine";
import { tiered, type Bank } from "./core";

/** how a blow is said, with its article; one is dealt per line */
export const SHOTS: Readonly<Record<BlowKind, readonly string[]>> = {
  jab: ["a stiff jab", "a snapping jab", "a sharp jab", "a hard jab", "a straight jab", "a lightning jab", "a laser jab"],
  hook: ["a big hook", "a thudding hook", "a heavy hook", "a looping hook", "a crunching hook", "a monster hook", "a wrecking-ball hook"],
  kick: ["a big kick", "a thudding kick", "a front kick", "a heavy kick", "a crunching kick", "a booming kick", "a whipping kick"],
  slam: ["the hammer fist", "a double-fisted hammer", "an overhead smash", "a crushing hammer blow", "a sledgehammer smash", "a two-fisted hammer"],
};
export const KIND_WORD: Readonly<Record<BlowKind, string>> = { jab: "jab", hook: "hook", kick: "kick", slam: "hammer fist" };
/** Chog Fight v3: a takedown, a throw or a flying move said with its article ({move}); one is dealt per line */
export const MOVES: Readonly<Record<TakedownKind | FlyingKind, readonly string[]>> = {
  "double-leg": ["a double-leg", "a double-leg takedown", "a driving double-leg"],
  suplex: ["a suplex", "a big suplex", "a belly-to-belly suplex"],
  slam: ["a body slam", "a huge slam", "a pick-up slam"],
  clothesline: ["a clothesline", "a running clothesline", "a big clothesline"],
  spear: ["a spear", "a running spear", "a thudding spear"],
  elbow: ["a flying elbow", "an elbow off the top"],
  crossbody: ["a crossbody", "a flying crossbody"],
  knee: ["a flying knee", "a jumping knee"],
};

export const FIGHT_BANK: Bank = {
  intro: {
    2: [
      "{red} versus {blue}! Main event!",
      "Main event time: {red} against {blue}!",
      "{red} against {blue}! Here we go!",
      "Here they are: {red} and {blue}!",
      "{red} and {blue}, face to face!",
      "{red} meets {blue}! Listen to this!",
      "Stage set! {red} against {blue}!",
      "{red} and {blue}, eyes locked!",
      "Lights hot! {red} against {blue}!",
      "{red} in red, {blue} in blue!",
      "{red} versus {blue}! The arena rises!",
      "Tonight: {red} against {blue}!",
      "Red corner, {red}! Blue corner, {blue}!",
    ],
  },
  "intro.fav": {
    1: [
      "{fav} comes in as the favourite, but {dog} has come to fight.",
      "{dog} is the underdog tonight, and {fav} is the one to beat.",
      "The odds favour {fav}. {dog} did not come here to lose.",
      "{fav} is expected to take this. {dog} has other ideas.",
      "{fav} is the favourite, {dog} is the danger.",
      "Everyone says {fav}. {dog} says otherwise!",
      "{dog} is the live underdog, {fav} the hot favourite.",
    ],
  },
  "round.first": {
    2: [
      "Round one! Here we go!",
      "There's the bell! Round one is on!",
      "The opening bell! Let the fireworks begin!",
      "Round one, and the crowd is on its feet!",
      "Ding ding! Round one!",
      "Touch gloves, and we are under way!",
      "Round one! Hands up, chins down!",
      "Here's the bell, and here comes the action!",
      "The bell! Round one, let's see what they've got!",
      "And we are live! Round one!",
      "Round one! Buckle up!",
    ],
  },
  "round.mid": {
    1: [
      "Round {round}! Back to work!",
      "The bell for round {round}!",
      "Here we go, round {round}!",
      "Round {round} is under way!",
      "Out they come for round {round}!",
      "Seconds out, round {round}!",
      "Round {round}, and the stakes just went up!",
      "Back at it! Round {round}!",
      "Round {round}! Fresh legs, fresh plans!",
      "The bell goes for round {round}, and so do they!",
    ],
  },
  "round.last": {
    2: [
      "Final round! Everything on the line!",
      "The last round! It's now or never!",
      "Here's the bell for the final round!",
      "Final round! Leave it all in the ring!",
      "Last round! Somebody has to make it happen!",
      "Round {round}, the final round! This is where legends are made!",
      "The final round! No tomorrow, no excuses!",
      "Last round! Empty the tank!",
      "Round {round}! The last chapter starts now!",
      "This is it! The final round!",
    ],
  },
  feel: {
    0: [
      "A breather, both circling.",
      "Both fighters circling, looking for an opening.",
      "Plenty of feints, nobody committing.",
      "{a} takes the centre of the ring.",
      "{a} is stalking, {b} moving well.",
      "Cagey stuff. The crowd wants someone to let go.",
      "{a} prowling, {b} waiting for the moment.",
      "A chess match in here right now.",
      "{a} pumps the feints, and {b} isn't biting.",
      "Both looking for the big one, neither finding the opening.",
      "{b} on the move, {a} following.",
      "The calm before the storm, maybe.",
    ],
  },
  "feel.early": {
    0: [
      "They're feeling each other out.",
      "Early days. Both reading the other.",
      "Plenty of respect in the opening exchanges.",
      "{a} probing early, {b} patient.",
      "Nobody wants to make the first mistake.",
      "Feeling-out process, the crowd getting restless.",
    ],
  },
  "feel.late": {
    0: [
      "Both taking a breather.",
      "A moment to reset after all that.",
      "They circle, both breathing hard.",
      "{a} buying time, {b} stalking.",
      "Both fighters regrouping, nobody in a hurry.",
    ],
    1: ["The calm before another storm."],
  },
  big: {
    2: [
      "Big shot from {a}!",
      "Oh! {a} lands {shot}!",
      "{a} connects with {shot}, and {b} felt that!",
      "What a shot! {Shot} from {a}!",
      "{a} cracks {b} with {shot}!",
      "Bang! {Shot} from {a}!",
      "Ooh, the crowd felt that! {b} eats {shot}!",
      "{a} rocks {b} with {shot}!",
      "Oh my! {Shot} right on the button from {a}!",
      "{a} plants {shot} on {b}! The crowd erupts!",
      "Unbelievable! {Shot} from {a}!",
      "{a} uncorks {shot}! {b} is rattled!",
      "Crack! {a} with {shot}!",
      "Huge! {a} lands {shot} flush!",
    ],
  },
  combo: {
    1: [
      "Nice combination from {a}, {n} shots land.",
      "Quick hands! {a} with a {n}-shot burst.",
      "Tidy little burst there, {n} from {a}.",
    ],
    2: [
      "{a} unloads! {N} shots, all landing!",
      "{N}-piece combination from {a}!",
      "{a} lets the hands go, {n} clean shots!",
      "Combination! {a} lands {n} in a row!",
      "{a} opens up on {b}, {n} shots!",
      "{a} strings {n} together! {b} covers up!",
      "A flurry! {N} from {a}!",
      "{a} empties the arsenal, {n} strikes landed!",
      "Lightning hands from {a}! {N} shots!",
      "{a} is teeing off! {N} shots on {b}!",
    ],
  },
  land: {
    0: [
      "{a} lands {shot}.",
      "Nice {kind} from {a}.",
      "{a} finds a home for {shot}.",
      "{a} sneaks in {shot}.",
      "{Shot} gets through for {a}.",
      "In goes {shot} from {a}.",
      "{b} takes {shot} from {a}.",
      "Tidy {kind} from {a}, right on target.",
      "There's {shot} from {a}, and the crowd likes it.",
      "Good work from {a}, {shot} on the mark.",
      "{a} chips away with {shot}.",
      "{b} walks onto {shot}.",
    ],
  },
  slip: {
    0: [
      "Lovely head movement! {a} slips the {kind}.",
      "{b} misses, and {a} makes it look easy.",
      "Not there! {a} sways away from the {kind}.",
      "{a} ducks under the {kind}, and {b} hits air.",
      "{b} fires the {kind}, and {a} is long gone.",
      "Whoosh! The {kind} sails right past {a}.",
    ],
    1: [
      "{b} swings, and {a} isn't there!",
      "Great reflexes! {a} rolls under it!",
      "Too slick! {a} slips it.",
      "{a} is as slippery as soap tonight!",
      "What reflexes from {a}! {b} finds nothing!",
    ],
  },
  whiff: {
    0: [
      "Nothing there! The {kind} from {a} hits thin air.",
      "Way too much on it! {a} overcommits and misses.",
      "By a mile! {a} misses with the {kind}.",
      "{b} watches the {kind} from {a} sail past.",
    ],
    1: [
      "{a} swings and misses with the {kind}!",
      "Big {kind} from {a}, but it hits fresh air!",
      "{a} loads up, and whiffs!",
      "Wild {kind} from {a}, nowhere near!",
      "Ooh, {a} misses with the big one!",
      "{a} swings for the fences and connects with nothing!",
      "That {kind} from {a} would have ended it. It missed!",
    ],
  },
  block: {
    0: [
      "Blocked! {b} gets nothing for that {kind}.",
      "{b} throws the {kind}, {a} takes it on the arms.",
      "Good guard from {a}, nothing gets through.",
      "{a} catches the {kind} on the gloves.",
      "Up go the gloves, and {a} blocks it.",
      "{b} tries the {kind}, and {a} is ready for it.",
      "{a} takes the {kind} on the forearms. No damage.",
      "Smart defence from {a}, the {kind} is smothered.",
      "{a} sees the {kind} coming a mile off.",
    ],
  },
  clinch: {
    0: [
      "{a} ties {b} up in the clinch.",
      "Into the clinch they go.",
      "{a} grabs hold, and the referee is watching.",
      "They're tangled up in the clinch.",
      "{a} smothers the work.",
      "Clinch, and the referee wants them working.",
      "{a} holds on, {b} trying to break free.",
      "{a} wraps {b} up. Breather time.",
      "{a} hugs it out. Smart, or desperate?",
      "A bear hug from {a}! The referee is not impressed.",
    ],
  },
  "clinch.long": {
    0: [
      "Break it up, says the crowd!",
      "Somebody tell them it's a fight, not a hug-a-thon!",
    ],
    1: [
      "Long clinch, and the crowd is booing!",
      "The crowd doesn't like this, too much holding!",
      "Still in the clinch, and the boos ring out!",
      "The fans want fireworks, not a slow dance!",
    ],
  },
  taunt: {
    1: [
      "{a} is showboating! Hands down, playing to the crowd!",
      "Look at {a}, waving {b} in!",
      "{a} is enjoying this, a little dance for the fans!",
      "Oh, the confidence! {a} is taunting {b}!",
      "Oh, {a} is having fun now!",
      "{a} sticks the chin out! Come on then!",
      "{a} does a shimmy! The crowd loves it!",
      "The swagger on {a}! Unreal!",
      "{a} beckons {b} forward! Pure theatre!",
      "A little flex for the fans from {a}! They love it!",
      "{a} is putting on a show for the cameras!",
    ],
  },
  control: {
    1: [
      "{a} dictating the pace, {b} on the back foot.",
      "Listen to this crowd! {a} is taking every exchange!",
    ],
    2: [
      "{a} is taking over this fight!",
      "This is all {a} right now!",
      "{a} has found the range, and {b} needs answers!",
      "Momentum swinging to {a}!",
      "Forward, forward, forward! {a} is walking {b} down!",
      "The tide is turning! {a} is in charge!",
      "{a} has seized control, and the crowd knows it!",
      "Look at this! {a} is in the zone!",
      "Here comes the storm! {a} is pouring it on!",
      "{a} has {b} on the run!",
      "{a} senses it! The pressure is relentless!",
      "{a} owns this ring right now!",
    ],
  },
  "control.still": {
    1: [
      "{a} is still bossing this.",
      "Still all {a} out there.",
      "{a} keeps the pressure on.",
      "No let-up from {a}.",
      "{a} is relentless, {b} still searching for answers.",
      "{a} is in cruise control now.",
    ],
  },
  hurt: {
    2: [
      "{a} is hurt!",
      "{a} is in real trouble here!",
      "{a} is wobbling, and {b} senses it!",
      "Rubber legs! {a} is in all sorts of trouble!",
      "{a} looks shaky! Can {a} hold on?",
      "The place is on its feet! {a} is in survival mode!",
      "{a} needs to weather this storm!",
      "The legs are going on {a}! {b} is hunting!",
      "{b} has {a} hurt! Here comes the onslaught!",
      "{a} is holding on for dear life!",
      "That one shook {a} to the boots!",
      "Oh, that hurt! {a} is seeing stars!",
    ],
  },
  stats: {
    0: [
      "Listen to this crowd! {La} landed for {a}, {lb} for {b}.",
      "Look at this pace! {a} on {la}, {b} on {lb}.",
      "Count them up: {la} for {a}, {lb} for {b}. Plenty to shout about!",
      "Here's the count! {a} has landed {la}, {b} {lb}.",
      "{a} on {la}, {b} on {lb}, and this crowd wants more!",
      "Strikes landed? {La} for {a}, {lb} for {b}. What a show!",
      "Still plenty of fight left! {La} for {a}, {lb} for {b}.",
      "This crowd is loving it! {La} strikes for {a}, {lb} for {b}.",
    ],
  },
  tenSecs: {
    1: [
      "Ten seconds left in the round!",
      "Ten seconds to go in round {round}!",
      "Final ten seconds of the round, finish strong!",
      "Ten seconds! Big finish to the round, please!",
      "Into the last ten seconds of round {round}!",
      "Ten seconds! Steal the round!",
      "Ten to go! Somebody make a statement!",
      "There's the clapper! Ten seconds!",
    ],
  },
  down: {
    3: [
      "Down goes {b}! {Shot} from {a}!",
      "{b} is down! What {shot} from {a}!",
      "{a} drops {b} with {shot}!",
      "{b} hits the canvas! {a} with {shot}!",
      "Knockdown! {a} puts {b} on the floor!",
      "{a} floors {b}! The count is on!",
      "Timber! {b} is down!",
      "{b} is down! The place explodes!",
      "Oh! {Shot}, and {b} is on the deck!",
      "Down! {b} is down! {a} did that!",
      "{a} sends {b} crashing down!",
      "{b} is down! Unbelievable!",
    ],
  },
  "down.again": {
    3: [
      "{b} is down for the {downs} time!",
      "Down again! That's the {downs} knockdown for {b}!",
      "{a} drops {b} a {downs} time!",
      "{b} is down again! {Shot} from {a}!",
      "Again! {b} hits the canvas for the {downs} time!",
      "{b} goes down again! The referee is looking hard at this!",
    ],
  },
  up: {
    2: [
      "What a recovery! {a} is up at {count}!",
      "{a} beats the count! Up at {count}!",
      "Up at {count}, and {a} is still in this!",
      "{a} gets up at {count}! What heart!",
      "{a} rises at {count}! We go again!",
      "Back up at {count}! {a} is tough as nails!",
      "On the feet at {count}! {a} fights on!",
      "{a} shakes it off! Up at {count}!",
      "Up at {count}! {a} refuses to stay down!",
      "At {count}, {a} is back on the feet!",
      "{a} hauls up at {count}! This crowd is going crazy!",
      "Up at {count}!",
      "{a}, up at {count}!",
    ],
  },
  "roundEnd.kd": {
    1: [
      "Round {round}! The knockdown makes it {a}'s.",
      "Bell! {a} had {b} on the floor!",
      "Round {round} to {a}, knockdown and all.",
      "Bell! A knockdown round for {a}.",
      "Round {round} to {a}, with a knockdown!",
      "Bell! {a}'s round, {b} was down.",
    ],
    2: [
      "Bell! {a} dropped {b}. Big round!",
      "Bell! What a round for {a}!",
    ],
  },
  "roundEnd.big": {
    1: [
      "Round {round}, and that was all {a}.",
      "Bell! {a}'s round, {la} to {lb}!",
      "That's round {round}, a clear one for {a}.",
      "Bell! {a} won that round big.",
      "Round {round} to {a}, no doubt about it.",
      "Bell! All {a}! What a round!",
      "Bell! A big round for {a}.",
      "Bell! {a} put on a show.",
    ],
  },
  "roundEnd.edge": {
    0: [
      "End of round {round}. {a} edged it.",
      "Bell! Close, but {a} did more.",
      "Close! Just {a}'s round, {la} to {lb}.",
      "Round {round} over. {a} nicked that one.",
      "The bell sounds, a slight edge to {a}.",
      "Bell! Just {a}'s round.",
    ],
    1: ["Bell! A close one, {a} edges it."],
  },
  "roundEnd.even": {
    0: [
      "Round {round}, and it's hard to split them.",
      "That's the bell! An even round, honours shared.",
      "Round {round} done, too close to call.",
      "Bell! Nothing between them in that round.",
      "End of round {round}, and they're level.",
      "Bell! Even stuff, and what a round!",
    ],
    1: ["Bell! Too close to call!"],
  },
  ko: {
    3: [
      "{b} is down!",
      "Down goes {b}!",
      "{b} drops!",
      "Flat on the canvas!",
      "{b} crumbles!",
      "{b} is down! Can {b} beat the count?",
      "Oh! {a} drops {b}! This could be it!",
      "{a} lands {shot}! {b} goes down hard!",
      "Bang! {Shot}! {b} is on the canvas!",
      "{a} uncorks {shot}! {b} crashes down!",
      "Down goes {b}, and {b} is not moving!",
      "{Shot}! Down goes {b}! The count is on!",
    ],
  },
  winner: {
    3: [
      "It's all over! {a} wins by knockout!",
      "Ten! That's it! {a} has knocked out {b}!",
      "{b} can't beat the count! {a} wins it!",
      "The referee waves it off! {a} is the winner!",
      "And it's over! Knockout victory for {a}!",
      "Ten, and out! {a} wins it in round {round}!",
      "That's the end! {a} by knockout!",
      "{a} wins! What a finish!",
      "Counted out! {a} takes it!",
      "It's over! {a} stops {b} in round {round}!",
      "Ten! {a}! Unbelievable scenes!",
      "{a} has done it! Knockout in round {round}!",
      "Ten! Lights out for {b}! {a} wins!",
    ],
  },
  replay: {
    1: [
      "Let's see that again!",
      "Here's the replay!",
      "Watch that again, right on the button!",
      "One more look at {shot} from {a}.",
      "In slow motion: {shot}, flush.",
      "Look at the timing from {a}. Perfect.",
      "Replay! Watch the legs go on {b}!",
      "There it is, {shot}, the fight-ender.",
      "Slow it down: {a} sets it up and lets {shot} fly.",
      "From this angle, {shot} looks even bigger!",
    ],
  },
  "verdict.comeback": {
    2: [
      "{a} came off the canvas to win!",
      "Knocked down earlier, and {a} came back to win!",
      "What a comeback from {a}! Down, never out!",
      "{a} was down, and {a} wins it!",
      "Up off the floor to win! That's {a}!",
      "{a} refused to lose! Canvas to the win!",
    ],
  },
  "verdict.dominant": {
    1: [
      "What a performance from {a}! {La} to {lb}!",
      "{b} never got going. All {a}.",
      "Total control from {a}, start to finish.",
      "{a} ran the show from the opening bell.",
    ],
    2: [
      "{a} made that look easy. {la} to {lb}!",
      "A masterclass from {a}!",
    ],
  },
  "verdict.war": {
    2: [
      "What a war! {a} survives it!",
      "Both down, and {a} had the last word!",
      "A classic! {a} wins a back-and-forth battle.",
      "Fight of the night! {a} survives a slugfest!",
      "Give them both a raise! {a} wins!",
      "Down, up, down again! {a} wins the madness!",
    ],
  },
  verdict: {
    1: [
      "Job done for {a}! {La} strikes landed!",
      "{a} does the business tonight!",
    ],
    2: [
      "{a} wins, and the crowd is up!",
      "Hands raised! {a} is victorious!",
      "{a} wins, and what a performance!",
      "Statement made! {a} wins!",
    ],
  },
  takedown: {
    1: [
      "{a} takes {b} down with {move}.",
      "{Move} from {a}, and {b} is on the mat.",
      "{a} gets {b} down to the mat.",
      "{a} drags {b} down.",
    ],
    2: [
      "{Move}! {a} plants {b}!",
      "{a} with {move}! What a throw!",
      "Huge! {Move} from {a}!",
      "Timber! {b} hits the mat hard!",
      "{Move}! The whole ring shakes!",
      "Wow! {a} puts {b} on the mat!",
    ],
  },
  "takedown.cover": {
    2: [
      "{Move} from {a}, and the cover!",
      "{a} hits {move} and makes the cover!",
      "{Move}! {a} covers!",
      "{a} plants {b} and goes for the pin!",
      "{Move}, and {a} hooks the leg!",
      "{a} puts {b} down and dives on top!",
      "{Move}! Now the cover!",
      "{Move} by {a}! Pin attempt!",
      "Straight to the pin!",
      "Pin attempt now!",
      "{Move}! Cover!",
      "Straight into the cover!",
    ],
  },
  stuffed: {
    1: [
      "{a} stuffs the takedown!",
      "{b} shoots, and {a} sprawls!",
      "No chance! {a} stuffs it!",
      "Takedown stuffed by {a}.",
      "{b} goes for the legs. {a} says no.",
      "{a} reads the shot and stuffs it.",
      "Great sprawl from {a}!",
    ],
  },
  ground: {
    1: [
      "Shots raining down from {a}!",
      "Ground and pound from {a}!",
      "From the top, {a} goes to work.",
      "{b} covers up on the mat!",
      "{a} pounds away from the top!",
      "Heavy shots on the ground from {a}!",
      "{a} is all over {b} down there!",
    ],
  },
  flying: {
    2: [
      "{a} takes flight! {Move}!",
      "Airborne! {Move} from {a}!",
      "{Move}! {a} flies in!",
      "{a} leaps! {Move} lands flush!",
      "What athleticism! {Move} from {a}!",
      "Up and over! {a} crashes onto {b}!",
      "{a} launches! Right on target!",
    ],
  },
  "flying.cover": {
    2: [
      "{a} flies in with {move}, and covers!",
      "{Move}! {a} lands it and makes the cover!",
      "{a} lands {move}! Cover!",
      "{Move} lands! {a} goes for the pin!",
      "{a} connects with {move}, and the cover!",
      "What a flight! {a} covers!",
      "{Move}! And the cover is on!",
      "Lands it! Cover!",
      "Lands and covers!",
      "On target! Cover!",
      "{Move}, then the cover!",
    ],
  },
  "flying.miss": {
    1: [
      "{a} flies and hits nothing but canvas!",
      "Wipeout! {a} misses big!",
      "{a} leaps, and {b} steps aside!",
      "Nobody home! {a} crashes to the mat!",
      "{a} takes flight and finds only air!",
      "{b} moves, and {a} eats the canvas!",
    ],
  },
  cover: {
    2: [
      "{a} covers!",
      "Cover by {a}!",
      "The cover!",
      "{a} hooks a leg!",
      "Pin attempt!",
      "Here's the cover!",
      "{a} drops on top!",
    ],
  },
  nearFall: {
    3: [
      "Kick-out at two! {a} survives!",
      "Two… and {a} kicks out!",
      "So close! {a} kicks out at two!",
      "{a} gets a shoulder up! Two only!",
      "Not yet! {a} kicks out!",
      "Out at two! {a} refuses to stay down!",
      "{a} kicks out! The crowd can't believe it!",
      "Two! {a} is still alive!",
    ],
  },
  "nearFall.one": {
    2: [
      "Out at one! {a} wants no part of that!",
      "One, and {a} is out!",
      "Only a one count! {a} bursts out!",
      "{a} kicks out at one!",
      "Easy kick-out for {a}!",
      "One! {a} powers out!",
    ],
  },
  pin: {
    3: [
      "Three! {a} pins {b}!",
      "One, two, three! It's over!",
      "Three! {b} is pinned!",
      "That's three! {a} gets the pin!",
      "{b} can't kick out! Three!",
      "Three count! {a} has done it!",
      "Three! {a} keeps {b} down!",
      "Three! It's all over! {a} pins {b}!",
    ],
  },
  "winner.pin": {
    3: [
      "{a} wins by pinfall!",
      "Pinfall victory for {a}!",
      "{a} pins {b} in round {round}! What a win!",
      "It's over! {a} wins it on the mat!",
      "The referee counts three! {a} is the winner!",
      "{a} gets the three count and the win!",
      "Pinned in round {round}! {a} wins!",
      "{a} wins! {b} could not kick out!",
    ],
  },
  distance: {
    2: [
      "Final bell! To the judges!",
      "The distance! Judges decide!",
      "That's the bell! Scorecards!",
      "Time! It goes the distance!",
      "The bell! Both still standing!",
      "It's going to the cards!",
      "Bell! The judges have it!",
    ],
  },
  judges: {
    1: [
      "Here are the cards.",
      "The judges' scores are in.",
      "Let's go to the scorecards.",
      "Here come the scores.",
      "The cards are in.",
      "Here's how they scored it.",
    ],
  },
  scorecard: {
    1: [
      "That's {score}.",
      "It's {score}.",
      "Card reads {score}.",
      "It reads {score}.",
      "Judge says {score}.",
      "Scored {score}.",
      "{Score} there.",
    ],
  },
  "scorecard.last": {
    2: [
      "Final card: {score}!",
      "Last card… {score}!",
      "The last one: {score}!",
      "Third card: {score}!",
      "And the third: {score}!",
      "Finally, {score}!",
      "Card three… {score}!",
    ],
  },
  suspense: {
    2: [
      "By unanimous decision…",
      "All three judges agree…",
      "Unanimous! It goes to…",
      "The judges all agree… and it's…",
      "A clear decision… for…",
      "Unanimous decision… for…",
      "Three cards, one call…",
    ],
  },
  "suspense.split": {
    2: [
      "We have a split decision!",
      "A split decision… for…",
      "Split decision! Whose hand goes up?",
      "Split decision… and it's…",
      "Two judges to one…",
      "By split decision…",
      "It's a split! For…",
    ],
  },
  raise: {
    3: [
      "{a}! {a} gets the decision!",
      "And the hand goes up for {a}!",
      "It's {a}! {a} wins on the cards!",
      "{a} gets the nod from the judges!",
      "The judges pick {a}! What a fight!",
      "{a} wins it on the scorecards!",
      "Hand raised! {a} takes the decision!",
      "{a}! Three rounds, and {a} gets it done!",
    ],
  },
  "raise.split": {
    3: [
      "{a}! {a} takes the split decision!",
      "Split decision to {a}! What a fight!",
      "{a} edges it on the cards!",
      "Two judges say {a}! {a} wins it!",
      "{a} gets the split decision!",
      "By the narrowest margin… {a}!",
      "{a} squeaks it! Split decision!",
    ],
  },
  "pick.ahead": {
    1: [
      "Your pick {p} is ahead on the numbers, {pl} landed to {ol}.",
      "Good signs for your pick {p}, out-landing {b} {pl} to {ol}.",
      "Your pick {p} is doing the better work so far.",
      "Your pick {p} is looking sharp!",
      "Your pick {p} is in the driving seat!",
      "Your pick {p} is bossing it!",
    ],
  },
  "pick.behind": {
    1: [
      "Your pick {p} is behind, {pl} to {ol}. Time to turn it on.",
      "Your pick {p} needs more output, {pl} to {ol} right now.",
      "Come on, {p}! Your pick has some catching up to do.",
      "Your pick {p} needs a big moment.",
      "Dig in, {p}! Your pick is behind.",
      "Your pick {p} is in a hole. Fight back, {p}!",
    ],
  },
  "pick.level": {
    0: [
      "Dead level so far for your pick {p}.",
      "Nothing in it for your pick {p} and {b}.",
    ],
    1: [
      "Your pick {p} is right in this, {pl} landed to {ol}.",
      "Your pick {p} is hanging tough.",
      "Your pick {p} is matching {b} shot for shot.",
      "Your pick {p}, {pl} to {ol}. Anyone's fight!",
    ],
  },
  "pick.won": {
    2: [
      "Your pick {p} wins it! Great call!",
      "That's a winning ticket! {p} did it for you!",
      "Your pick {p} gets the win!",
      "Cash it in! Your pick {p} wins!",
      "Your pick {p} delivers!",
      "Yes! Your pick {p} is the last one standing!",
    ],
  },
  "pick.lost": {
    0: [
      "Not your night, your pick {p} came up short.",
      "Your pick {p} gave it everything.",
      "Hard luck, your pick {p} was stopped.",
      "Your pick {p} fought bravely. Next fight!",
      "Tough one. Your pick {p} could not finish the job.",
    ],
    1: ["Your pick {p} goes down swinging."],
  },
};

export const { lines: FIGHT_LINES, tiers: FIGHT_TIERS } = tiered(FIGHT_BANK);
