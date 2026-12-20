/*
 * The Derby race caller's lines, by pool.
 *
 * The lines come from the commentary research's phrase bank
 * (.claude/skills/live-commentary/references/phrasebank.json, the source of truth: a line added
 * here goes there too). Each pool lists its lines by the tier they were written for: 0 steady,
 * 1 lifted, 2 surge, 3 peak. The dealer (core.ts) deals a moment from the lines of its own tier
 * first, and widens to the nearest tier when that tier has fewer than
 * COMMENTARY.intensity.minTierLines lines left that fit (config.ts).
 *
 * Placeholders: {a} the runner the line is about (the leader, the one making the move), {b} the
 * other one (second, the one passed, the leader being chased), {c} third, {z} the back marker,
 * {gap} a distance ("a length and a half"), {gapz} the back marker's deficit, {place} a place
 * ("third"), {from} the winner's place at the bell, {x}/{y} the two in a photo in lane order (a
 * photo line never knows the winner), {n} the field size ("seven"), {trip} ("three laps"),
 * {lap}/{laps}/{done}/{togo} lap numbers in words, {p}/{pp} the viewer's pick and its place. A
 * capital ({A}, {Gap}) capitalises the value. A template is only dealt when every placeholder it
 * names is known, so a pool can mix lines that need more or fewer facts: the `straight` lines
 * naming {c} are dealt only when the third is close (race.ts), the `photo` lines naming {x}/{y}
 * whenever a photo is called.
 *
 * House style: short, present tense, real racecourse language; never say who wins before the
 * line; never a runner's name as an ordinary word (several runners are called after things:
 * see the commentary test).
 */
import { tiered, type Bank } from "./core";

export const RACE_BANK: Bank = {
  off: {
    1: ["There they go. {N} hopefuls, {trip}, one trophy."],
    2: [
      "And they're off in the Molandak Derby!",
      "They're away! A clean break, all {n} of them.",
      "The gates spring open, and the Derby is on!",
      "Off they go! {N} sets of tiny feet hit the track.",
      "And they're racing! {Trip} between them and glory.",
      "They're off! {N} runners, {trip}, one prize.",
      "Gates open! Here comes the charge to the first bend!",
      "They're away, and what a roar from the crowd!",
      "And they're off! Elbows out, little legs pumping!",
      "They jump, and the Molandak Derby is under way!",
      "And off they scamper! {N} in the field, {trip} to run.",
    ],
  },
  "off2": {
    1: ["Just the two of them, {a} and {b}, and they're away."],
    2: [
      "And they're off! A match race, {a} against {b}.",
      "Two runners, one prize, and they're away!",
      "They're off! {a} and {b}, {trip}, nowhere to hide.",
      "The gates open on a duel: {a} versus {b}!",
      "They're off in a straight shoot-out, {a} against {b}!",
      "And they're away! {Trip}, two runners, and no hiding place.",
      "Off they go! {a} and {b}, and only one prize!",
    ],
  },
  early: {
    0: [
      "It's {a} who shows the early speed, {b} on the shoulder.",
      "{a} takes up the running, {b} happy to follow.",
      "{a} goes to the front early. {b} settles second.",
      "Early leader: {a}. {b} is the nearest pursuer.",
      "{a} breaks smartest and leads by {gap} from {b}.",
    ],
    1: [
      "{a} pings the start and goes straight to the front.",
      "Quickest away is {a}, with {b} slotting in second.",
      "{a} wants it and takes it, {b} tucked in behind.",
      "{a} flies out and sets the tempo, {b} next.",
      "Lightning start by {a}, already {gap} up on {b}.",
      "{a} grabs the lead with {b} in hot pursuit.",
      "Out like a cork from a bottle, {a}! {b} chases.",
    ],
  },
  "early.level": {
    0: [
      "{a} and {b} go off in lockstep.",
      "Two in a line at the front early, {a} and {b}.",
    ],
    1: [
      "{a} and {b} come out together, nothing to split them.",
      "A dead-level break: {a} and {b} share it.",
      "{a} and {b} disputing the early lead, stride for stride.",
      "No early leader! {a} and {b} side by side.",
      "{a} and {b} both want it, and neither gives in.",
    ],
  },
  order: {
    0: [
      "{a} leads by {gap} from {b}, then {c}. {z} brings up the rear.",
      "Front to back: {a}, {b}, {c}, and {z} last of all.",
      "{a} heads them, {b} second, {c} third. {z} is last.",
      "{a} still leads, {b} tracking, {c} in third. {z} at the back.",
      "Here's how they run: {a} by {gap}, then {b}, then {c}.",
      "{a} sets the pace, {b} on the heels, {c} handy in third.",
      "{a} in front by {gap}. {b} and {c} lead the chase.",
      "{a} the pacemaker, {b} poised second, {c} third, {z} out the back.",
      "{a} is bowling along in front, {b} and {c} next up.",
      "Leading, {a}. Second, {b}. Third, {c}. Last of all, {z}.",
      "{a} leads them along, {b} and {c} sitting pretty. {z} has work to do.",
      "{a} out in front, {gap} clear, with {b} and {c} in pursuit.",
      "{z} is the back marker, {gapz} behind the leader {a}.",
    ],
    1: ["{a} still in charge, but {b} and {c} are lurking."],
  },
  "order.wide": {
    0: [
      "{a} is {gap} clear! {b} heads the rest, {c} third.",
      "{a} is all alone in front, {gap} up on {b}.",
      "{a} has {gap} in the bank. {b} heads the chasing pack, then {c}.",
      "A big gap: {a}, then daylight, then {b} and {c}.",
      "{a} streets ahead, {gap} up on {b}. {z} is last.",
      "{a} is {gap} to the good, with {b} and {c} the nearest pursuers.",
    ],
    1: [
      "{a} is miles clear! {b} and {c} lead the chase, {z} last.",
      "{a} by {gap}. The rest are in a different postcode!",
    ],
  },
  "order.level": {
    0: [
      "{a} and {b} together at the head of affairs, {c} next.",
      "Nothing between {a} and {b} up front. {c} sits third, {z} last.",
      "{a} and {b} upsides at the top, {c} in behind.",
      "Side by side up front, {a} and {b}, then {c}.",
      "{a} and {b} share the pace, {c} third, {z} at the back.",
    ],
    1: ["Two in a line at the front, {a} and {b}, with {c} poised."],
  },
  "order3": {
    0: [
      "{a} leads by {gap}, {b} second, {c} last of the three.",
      "{a} in front, {b} next, {c} bringing up the rear.",
      "{a} sets the pace from {b}, with {c} sitting last.",
      "{a} by {gap} from {b}, {c} {gapz} back.",
      "Three runners: {a} at the head, {b} tracking, {c} waiting.",
      "{a} leads the three, {b} on the heels, {c} in behind.",
    ],
    1: ["{a} out front, {b} sitting on the shoulder, {c} biding time."],
  },
  "order3.wide": {
    0: [
      "{a} is {gap} clear, with {b} and {c} a long way back.",
      "{a} well clear of {b}, and {c} is last.",
      "{a} is all alone up front, {b} and {c} with plenty to find.",
      "{a} has opened up {gap} on {b}, {c} last.",
      "A big lead for {a}, then {b}, then {c}.",
    ],
    1: ["{a} is streets clear! {b} and {c} need to get busy."],
  },
  "order3.level": {
    0: [
      "{a} and {b} together in front, {c} sits last.",
      "Nothing between {a} and {b}, with {c} {gapz} back.",
      "{a} and {b} side by side, {c} biding time at the back.",
      "{a} and {b} locked together, {c} watching on.",
      "{a} and {b} upsides, {c} tucked in behind them.",
    ],
    1: ["A two-way scrap up front, {a} and {b}. {c} waits."],
  },
  "order2": {
    0: [
      "{a} leads {b} by {gap}.",
      "{a} in front, {b} {gap} back and watching every stride.",
      "{b} sits {gap} behind {a}, waiting to pounce.",
      "{a} making the running, {b} {gap} adrift.",
      "{a} by {gap}, {b} content to stalk.",
      "{a} dictating, {b} biding time {gap} back.",
      "It's {a} by {gap}. {b} is in no hurry.",
    ],
  },
  "order2.wide": {
    0: [
      "{a} has {b} {gap} adrift.",
      "{a} well clear, {gap} up on {b}.",
      "{a} is all alone in front, {b} {gap} back.",
      "A big lead for {a}, {gap} over {b}.",
    ],
    1: [
      "{b} has a lot to find, {gap} behind {a}.",
      "{a} is {gap} clear. {b} needs to get busy!",
    ],
  },
  "order2.level": {
    0: [
      "{a} and {b} side by side, nothing in it.",
      "Stride for stride, {a} and {b}.",
      "{a} and {b} locked together, neither giving an inch.",
      "Upsides the whole way, {a} and {b}.",
      "Nothing to choose between {a} and {b} so far.",
    ],
    1: ["{a} and {b}, eyeball to eyeball."],
  },
  lead: {
    1: [
      "{a} goes on, and {b} is headed.",
      "{a} takes it up now, {gap} up on {b}.",
      "{a} edges ahead of {b} and leads.",
      "A new leader, and it's {a}, {gap} up on {b}.",
    ],
    2: [
      "{a} hits the front!",
      "And {a} swoops past {b} into the lead!",
      "Change at the top! {a} takes over from {b}!",
      "Here's {a}, and {a} leads!",
      "{a} sweeps by {b}! New leader!",
      "{b} is collared! {a} in front!",
      "And now it's {a}! {a} has the lead!",
      "{a} pounces, and {b} has lost the lead!",
      "Look out, {a} has taken charge!",
      "{a} storms to the front, {b} swallowed up!",
    ],
  },
  "lead.fav": {
    1: ["The favourite {a} is in charge now, {gap} up on {b}."],
    2: [
      "The favourite {a} hits the front!",
      "{a}, the favourite, takes over!",
      "And the favourite, {a}, goes to the front!",
      "There goes the favourite, {a}, into the lead!",
      "The market got it right so far! {a} leads!",
    ],
  },
  "lead.outsider": {
    2: [
      "Outsider alert! {a} hits the front!",
      "The long shot {a} is in front!",
      "Nobody gave {a} a chance, and {a} leads!",
      "{a}, at a big price, takes the lead!",
      "Upset brewing! {a} goes to the front!",
      "Who saw that coming? {a} leads!",
    ],
  },
  "lead.late": {
    2: [
      "And {a} grabs the lead from {b}!",
      "{a} gets on top of {b}!",
      "{a} has collared {b}!",
      "{a} nails {b} and goes on!",
      "{a} wrestles the lead from {b}!",
    ],
    3: [
      "{a} goes past! {a} leads!",
      "{a}! {a} goes to the front!",
      "Now {a} leads! {b} is caught!",
      "{a} is past {b}! In front!",
      "Here comes {a}… and {a} leads!",
      "{b} is swallowed up! {a} in front!",
      "Big moment! {a} takes over!",
    ],
  },
  duel: {
    2: [
      "{a} and {b}, locked together!",
      "Nothing between {a} and {b}!",
      "{a} and {b}, stride for stride, neither yielding!",
      "It's a duel! {a} and {b} going at it!",
      "Couldn't split {a} and {b} with a ruler!",
      "Head to head, {a} and {b}!",
      "{a} says yes, {b} says no! Side by side!",
      "Toe to toe up front, {a} and {b}!",
      "Neither {a} nor {b} will give an inch!",
    ],
    3: [
      "{a} and {b}! Eyeball to eyeball!",
      "{a} and {b}, neck and neck!",
      "It's {a}! No, it's {b}! They're level!",
    ],
  },
  pass: {
    1: [
      "{a} slips past {b} into {place}.",
      "{a} goes by {b}, up to {place}.",
      "{a} picks off {b} for {place}.",
      "And {a} takes {place} from {b}.",
      "Into {place} goes {a}! {b} is demoted.",
      "Neat move from {a}, past {b} for {place}.",
      "{a} eases by {b}, {place} now.",
      "There goes {b}! {a} takes {place}!",
      "Up goes {a} to {place}, and {b} drops a spot.",
      "{a} squeezes past {b}. That's {place}.",
      "{a} moves into {place}, and {b} can't hold on.",
    ],
    2: ["{a} pounces on {b} and grabs {place}!"],
  },
  move: {
    1: [
      "{a} is making steady ground from the back, up to {place}.",
      "Big move from {a}, now {place}.",
    ],
    2: [
      "And here comes {a} from the back!",
      "Look at {a}! Up from the rear into {place}!",
      "{a} is flying through the field, {place} now!",
      "{a} has woken up, and charges into {place}!",
      "Here's {a}, picking them off one by one!",
      "{a} is eating up the ground, all the way to {place}!",
      "Don't forget {a}! Storming through to {place}!",
      "{a} carves through them and into {place}!",
      "Watch {a} go! From the back to {place} in a flash!",
      "{a} is on the march! Into {place}!",
      "Out of nowhere, {a}! Up into {place}!",
    ],
  },
  "move.last": {
    2: [
      "{a} was dead last, and now {a} is {place}!",
      "From last to {place}! What a move by {a}!",
      "From the very back, {a} is {place}!",
      "Last a moment ago, {a} is up to {place}!",
      "{a} has passed the whole back half! {Place} now!",
      "Remember {a} at the back? {a} is {place} now!",
    ],
  },
  gap: {
    0: [
      "And {a} stretches the advantage to {gap}.",
      "The margin grows, {a} by {gap} now!",
    ],
    1: [
      "{a} is opening up! {Gap} clear now.",
      "{a} kicks on, {gap} to the good.",
      "Daylight! {a} leads by {gap}.",
      "{a} turns the screw, {gap} clear of {b}.",
      "Pulling away now! {a} is {gap} clear of {b}.",
      "{b} is {gap} down on {a} and losing touch.",
      "{a} has stolen {gap} on {b}!",
      "Gone clear! {a} has {gap} in the bank.",
      "It's one-way traffic for {a}, {gap} up.",
    ],
    2: [
      "{a} is getting away from {b}! {Gap} now!",
      "{a} has gone! {Gap} clear and still going!",
    ],
  },
  closing: {
    0: ["{a} is chipping away, {gap} behind {b}."],
    1: [
      "{a} is closing on {b}, only {gap} in it now.",
      "The lead is shrinking. {a} is coming for {b}!",
      "{a} reels {b} in, just {gap} between them.",
      "Chasing hard! {a} is {gap} behind {b}.",
      "{b} still leads, but {a} is {gap} away and closing.",
      "The gap is coming down. {a} is {gap} off {b}.",
      "Stride by stride, {a} is gaining, {gap} the margin.",
      "{a} is hunting {b} down, {gap} to make up.",
    ],
    2: [
      "Here comes {a}, eating into the lead!",
      "{b} can hear {a} coming! {Gap} now!",
      "{a} has {b} in sight, {gap} to find!",
    ],
  },
  bunch: {
    0: ["It's congested up front, the leading four in a heap."],
    1: [
      "Only {gap} covers the first four!",
      "Tight as a drum up front, four of them inside {gap}!",
      "{a} leads, but the first four are separated by {gap}.",
      "A blanket would cover the first four!",
      "What a scrum at the top, four runners within {gap}!",
      "{a} is in front, just about, with four in a line!",
      "Four of them knotted together, {gap} the spread!",
    ],
  },
  "bunch3": {
    1: [
      "All three in a line, only {gap} between them!",
      "Nothing to choose between all three!",
      "Three across the track, {gap} covers the lot!",
      "{a} leads, but all three are within {gap}!",
      "Nothing in it! All three knotted together!",
      "It's a three-way tangle up front, {gap} the spread!",
    ],
  },
  lap: {
    0: [
      "Into lap {lap}: {a} in front, {b} second.",
      "That's lap {done} done, and {a} is still in charge.",
      "Past the post for lap {lap}, {a} heads {b}.",
      "{a} leads them into lap {lap}, {gap} up on {b}.",
      "{a} takes them through lap {done}, {gap} ahead of {b}.",
    ],
    1: [
      "Lap {lap}, and {a} leads by {gap} from {b}.",
      "They start lap {lap}, {a} by {gap}, {b} in pursuit.",
      "{Done} down, {togo} to go, and {a} leads the way!",
      "Lap {lap} of {laps}, and it's {a} from {b}.",
      "Round they go, lap {lap}, {a} leading, {b} the nearest.",
      "Lap {lap} now, and {b} is {gap} behind {a}.",
    ],
  },
  "lap.level": {
    1: [
      "Lap {lap}, and {a} and {b} are inseparable.",
      "Into lap {lap}, {a} and {b} side by side.",
      "{Done} down, {togo} to go, {a} and {b} level.",
      "They start lap {lap} with {a} and {b} locked together.",
      "Lap {lap} of {laps}, and nothing splits {a} and {b}.",
      "Lap {done} done, {a} and {b} joined at the hip.",
    ],
  },
  bell: {
    2: [
      "There's the bell! Final lap, {a} by {gap}!",
      "The bell rings! One lap left, {a} in front!",
      "Final lap! {a} leads, {b} is {gap} behind!",
      "Bell lap, and it's {a} from {b}!",
      "Here's the bell! {a} leads them into the last lap!",
      "One more lap! {a} by {gap}, {b} second!",
      "The bell! Last time round, {a} has the lead!",
      "Last lap now, and {a} is {gap} in front!",
      "One lap to go, and {a} is the one to catch!",
      "There goes the bell, and {a} still leads! {b} is next!",
      "The last lap! {a} in front, {b} in pursuit!",
    ],
    3: ["Ding! Final lap! {a} by {gap}!"],
  },
  "bell.level": {
    2: [
      "The bell rings, and {a} and {b} are locked together!",
      "Final lap! Nothing between {a} and {b}!",
      "Bell lap, side by side, {a} and {b}!",
      "There's the bell, and {a} and {b} can't be split!",
    ],
    3: [
      "One to go! {a} and {b}, neck and neck!",
      "Last lap! {a} and {b}, joined at the hip!",
    ],
  },
  turn: {
    1: ["The last bend, and {a} still has {b} at bay."],
    2: [
      "Round the final turn, {a} leads by {gap}!",
      "Into the last bend, {a} in front, {b} chasing!",
      "They sweep round the home turn, {a} by {gap}!",
      "Final bend! {a} leads, {b} poised!",
      "{a} leads them round the last turn!",
      "On the final turn, {a} has {gap} on {b}!",
      "Here's the turn for home, and {a} is in front!",
      "Into the final bend they go, {a} from {b}!",
      "{a} swings round the turn {gap} up, {b} winding up!",
    ],
  },
  "turn.wide": {
    1: [
      "Into the last bend, {a} well clear of {b}.",
      "Round the final turn, and {a} is miles clear!",
      "{a} rounds the last bend with {gap} in hand.",
    ],
    2: [
      "{a} turns for home {gap} clear!",
      "Final turn, {a} by {gap}, {b} has it all to do!",
      "{a} is clear at the turn, {b} needs a miracle!",
    ],
  },
  "turn.level": {
    2: [
      "Into the final turn, {a} and {b} together!",
      "Round the last bend, {a} and {b} side by side!",
      "{a} and {b} take the bend as one!",
      "The final turn, {a} and {b} locked in battle!",
    ],
    3: [
      "Final turn! Can't split {a} and {b}!",
      "{a} and {b} together! This will be close!",
    ],
  },
  straight: {
    2: [
      "Into the home straight! {a} leads!",
      "They straighten for home, {a} by {gap}!",
      "Home straight! {a} in front, {b} chasing!",
      "Here they come for home! {a} by {gap}!",
      "Into the straight, {a} has {gap} on {b}!",
      "{a} kicks for home, {gap} up!",
      "Up the straight they come, {a} in front!",
      "They turn for home, and {a} is in front by {gap}!",
      "The run to the line! {a} leads, {b} giving chase!",
      "Into the straight, and {a} has {b} to beat!",
      "Into the straight! {a}, {b}, {c}, all in with a shout!",
      "Home straight! {a} from {b}, and {c} is coming too!",
      "They turn for home, {a}, then {b}, then {c}!",
      "Up the straight, {a} leads, {b} and {c} in pursuit!",
      "Into the straight, {a} by {gap}, {b} and {c} next!",
    ],
    3: [
      "Home straight! It's {a}, then {b}!",
      "Here's the straight! {a}! {b}! Everything on the line!",
      "Three of them in it! {a}, {b}, {c}!",
    ],
  },
  "straight.wide": {
    1: [
      "Up the straight, and {a} has a big lead!",
      "{a} comes into the straight with {gap} in hand!",
      "Home straight, and {a} only has to keep going!",
    ],
    2: [
      "Home straight! {a} is well clear!",
      "Into the straight, {a} {gap} clear!",
      "{a} {gap} up as they turn for home!",
      "They turn in, and {a} is a street ahead!",
    ],
  },
  "straight.level": {
    2: ["Together into the straight, {a} and {b}! Hold on!"],
    3: [
      "Into the straight, {a} and {b} together!",
      "Home straight! {a} and {b} side by side!",
      "They straighten up, nothing between {a} and {b}!",
      "Here they come, {a} and {b} locked together!",
      "Into the straight, upsides! {a}! {b}!",
    ],
  },
  surge: {
    2: [
      "{a} is flying late!",
      "Here comes {a}!",
      "{a} is finishing like a train!",
      "And here comes… {a}!",
      "{a} has found another gear!",
      "Listen to the crowd! {a} is motoring now!",
      "Look at {a} go!",
      "Watch this! {a} is closing fast!",
      "{a} has the turbo on!",
      "{a} picks up and absolutely flies!",
      "{a} is coming with a big run!",
      "Here's {a}, with a burst of pace!",
      "What a late run from {a}!",
    ],
    3: ["{a}! {a} is storming home!"],
  },
  "surge.home": {
    3: [
      "{a}! {a} is flying!",
      "And here comes {a}! Late, late, late!",
      "{a} is charging! Can {a} get there?",
      "Here's {a}! What a burst!",
      "{a} is coming like a steam train!",
      "Look out! {a} is flying home!",
      "{a}! Out of the clouds!",
    ],
  },
  "surge.field": {
    2: [
      "{a} is scything through the field, {place} now!",
      "{a} is passing them like they're standing still!",
      "{a} is weaving through traffic, into {place}!",
      "{a} is picking them off, up to {place}!",
      "Here's {a}, through the gaps and into {place}!",
      "{a} is tearing through the field!",
    ],
  },
  fade: {
    1: [
      "{a} is tiring!",
      "Oh dear, {a} has run out of puff!",
      "{a} is starting to struggle!",
      "Weakening now! {a} can't hold this pace!",
      "The crowd groans! The tank is empty for {a}.",
      "{a} can't go with {b}!",
      "Nothing left to give! {a} is fading fast.",
      "{b} has burned off {a}!",
      "{a} is treading water now!",
      "Going backwards! {a} is spent!",
      "{a}'s legs have gone!",
      "That's the end of the challenge from {a}.",
    ],
  },
  nearLine: {
    2: [
      "{a} {gap} up, {b} the nearest!",
      "The crowd roars! {a} is nearly there!",
    ],
    3: [
      "{a} by {gap}, the line is coming!",
      "{a} still in front!",
      "{a}, with {b} next!",
      "{a} leads by {gap}! Here's the post!",
      "A few strides left! {a} in front!",
      "{a} in front! {b} in pursuit! The line!",
      "{a}! Just {gap}! Here's the line!",
      "{a} leads! {b} chasing! The line!",
    ],
  },
  "nearLine.closing": {
    3: [
      "{b} closing on {a}!",
      "Here comes {b} at {a}!",
      "{b} is eating into the lead!",
      "{a} in front, but {b} is coming!",
      "{b} chasing {a} all the way!",
      "{b} with every stride! {a} hanging on!",
      "{a} desperately holding {b}!",
      "{b} is flying at {a}! Can {a} last?",
    ],
  },
  "nearLine.level": {
    3: [
      "{a} and {b} together, it's desperately close!",
      "{a} and {b}, nothing in it!",
      "Neck and neck, {a} and {b}, here's the line!",
      "Can't split them, {a} and {b}!",
      "{a}! {b}! Together!",
      "{a} and {b}, all the way to the line!",
    ],
  },
  photo: {
    3: [
      "Photo!",
      "It's a photo!",
      "Photo finish!",
      "Too close to call! Photo!",
      "Who got it? It's a photo!",
      "They hit the line together! Photo!",
      "Desperately close! We need the photo!",
      "Nothing in it! It's a photo finish!",
      "On the line together! It's a photograph!",
      "My word! That's a photo!",
      "I can't split them! Photo!",
      "Together at the post! Photo finish!",
      "Oh, that is tight! Photo!",
      "Bobbing together on the line! Photo!",
      "{x} and {y} cross as one! Photo!",
      "{x} on one side, {y} on the other! It's a photo!",
      "{x} and {y} together! Photo finish!",
      "Photo! Was it {x} or {y}?",
      "{x} or {y}? We need the photo!",
      "{x} and {y} flash past together! Photo!",
    ],
  },
  result: {
    2: ["{a} by {gap}. So cruel on {b}!"],
    3: [
      "It's {a}, by {gap}!",
      "{a} gets it, by {gap}!",
      "The verdict: {a}, by {gap}!",
      "It goes to {a}, by {gap}!",
      "{a} has it, by {gap}!",
      "The photo says {a}, by {gap}!",
      "And the judge says… {a}! By {gap}!",
      "{a} by {gap}! Heartbreak for {b}!",
      "Given to {a}, by just {gap}!",
      "{a} wins the photo by {gap}! What a race!",
      "It's {a}! {a} has nicked it by {gap}!",
      "The print is in… {a}, by {gap}!",
      "{a} got the bob, by {gap}!",
    ],
  },
  photoQuick: {
    3: [
      "Photo! {a} by {gap}!",
      "It's a photo… and {a} has it, by {gap}!",
      "Photo finish, and it's {a}, by {gap}!",
      "A photo on the line… {a} by {gap}!",
      "Photo! And {a} just gets it, by {gap}!",
      "Too close for the eye! Photo says {a}, by {gap}!",
      "It's a photo! {a} edges {b}, by {gap}!",
    ],
  },
  line: {
    3: [
      "{a} wins it, by {gap}!",
      "And it's {a}! {a} by {gap}!",
      "{a} crosses the line first, {gap} clear!",
      "{a} has won the Molandak Derby, by {gap}!",
      "{a} takes it! {Gap} the margin!",
      "First past the post, {a}, by {gap}!",
      "{a} gets there! {Gap} back to {b}!",
      "It's {a}! Home by {gap}!",
      "The crowd goes wild! {a} by {gap}!",
      "What a run! {a} wins by {gap}!",
      "{a} lands the Derby, by {gap}!",
      "{a} holds on, by {gap}! {b} so brave!",
      "{a}! {a} is the winner, by {gap}!",
    ],
  },
  "line.wide": {
    2: [
      "Easy! {a}, by {gap}!",
      "{a} wins easily, {gap} clear!",
      "{a} wins by {gap}, a class apart!",
      "{a} romps home, {gap} in front!",
      "{a} hacks up, by {gap}!",
      "{a} could have stopped for a snack! By {gap}!",
    ],
    3: [
      "{a} storms home by {gap}! A runaway!",
      "A demolition job! {a}, by {gap}!",
    ],
  },
  "line.wire": {
    3: [
      "{a} made every yard, and wins by {gap}!",
      "Wire to wire! {a}, by {gap}!",
      "{a} led from the gates to the line, {gap}!",
      "A front-running masterclass! {a} by {gap}!",
      "Never headed! {a} wins by {gap}!",
      "{a} set the pace and never let go, by {gap}!",
    ],
  },
  "line.fromBack": {
    3: [
      "{a} was {from} at the bell, and wins by {gap}!",
      "From {from} at the bell to first! {a} by {gap}!",
      "What a comeback! {a} came from {from}, by {gap}!",
      "{a} came from the clouds! By {gap}!",
      "{From} at the bell, and {a} still won it, by {gap}!",
      "Unbelievable! {a} from {from} to first, by {gap}!",
    ],
  },
  "line.fav": {
    3: [
      "The favourite obliges! {a} by {gap}!",
      "{a} justifies the faith, by {gap}!",
      "No upset here! {a}, by {gap}!",
      "The favourite delivers! {a} wins by {gap}!",
      "Just as the market said: {a}, by {gap}!",
      "{a} answers every question, by {gap}!",
    ],
  },
  "line.outsider": {
    3: [
      "Upset! {a} wins by {gap}!",
      "A shock result! {a}, by {gap}!",
      "The long shot comes in! {a} by {gap}!",
      "Tear up the form book! {a} by {gap}!",
      "{a} at a big price, and {a} wins by {gap}!",
      "Nobody saw that coming! {a} by {gap}!",
    ],
  },
  placings: {
    0: [
      "Second is {b}, third {c}.",
      "{b} is second, with {c} back in third.",
      "In the places: {b} second, {c} third.",
      "{b} the runner-up, {c} third.",
    ],
    1: [
      "{b} runs on for second, {c} takes third.",
      "{b} fills the runner-up spot, {c} completes the frame.",
      "Behind the winner, {b} second and {c} third.",
      "A fine second for {b}, {c} hangs on for third.",
      "{b} chased bravely for second, {c} third.",
      "{b} grabs second, {c} pinches third.",
    ],
  },
  "placings.two": {
    0: [
      "Hard luck on {b}, second best today.",
      "No disgrace for {b}, a gallant second.",
    ],
    1: [
      "{b} runs a brave race in second.",
      "{b} gave it everything, but has to settle for second.",
      "{b} pushed all the way and finishes second.",
      "{b} made a race of it. Second for {b}.",
    ],
  },
  throw: {
    0: [
      "{Col}, how's this one shaping?",
      "What do we make of the pace, {col}?",
      "{Col}, who's travelling best?",
      "{Col}, any early clues?",
      "{Col}, who catches the eye?",
      "{Col}, who looks good so far?",
    ],
  },
  "colour.read": {
    0: [
      "{a}, {pbp}. Travelling well.",
      "{a}, for me.",
      "{a} looks the one to catch, {pbp}. Travelling beautifully.",
      "Hard to fault {a} so far. Very smooth.",
      "{a} is in control of the pace, and that's dangerous.",
      "{a} has everything going right at the moment.",
      "I like the way {a} is going. Very relaxed.",
      "{a} is setting it up nicely, but it's a long way home.",
    ],
  },
  "colour.read.level": {
    0: [
      "Wide open, {pbp}.",
      "Anybody's race.",
      "Too close to call yet, {pbp}. Plenty to unfold.",
      "It's wide open. Nobody has a real advantage.",
      "Tight. Anybody's race from here.",
      "Honestly, {pbp}? I wouldn't split them yet.",
      "Nobody has shaken anybody off yet.",
      "Close, and nobody wants to blink first.",
    ],
  },
  "colour.lull": {
    0: [
      "Lovely rhythm in this race, {pbp}.",
      "The pace looks honest to me.",
      "Somebody will have to make a move soon.",
      "{a} sets the standard here, {pbp}.",
      "The ground is riding well today, {pbp}.",
      "Lovely to watch. Nobody is wasting a stride.",
      "Who has the most left? That's the question now.",
      "All eyes on {a}, {pbp}. The one to catch.",
    ],
  },
  "colour.early": {
    0: [
      "Good start from {a}, {pbp}. Nicely away.",
      "{a} jumped well. That's half the battle here.",
      "Lovely early speed from {a}.",
      "{a} wants to be handy. Sensible.",
      "Plenty of time yet. Long way to go, {pbp}.",
      "Clean start. Nobody lost ground there.",
    ],
  },
  "colour.lead": {
    0: [
      "Interesting. {a} has decided to make this a test.",
      "Tactically, that's a brave decision from {a}.",
      "There's a long way to go, but {a} looks keen.",
    ],
    1: [
      "Bold move from {a}, {pbp}. Going early.",
      "{a} wasn't waiting around for anybody.",
      "That'll sting for {b}.",
      "{a} is in the mood today.",
      "Now we've got a race, {pbp}!",
    ],
  },
  "colour.lead.fav": {
    0: [
      "{a} came in as the favourite for a reason, {pbp}.",
      "{a} is the one to catch now.",
      "Class is showing, {pbp}.",
    ],
    1: [
      "That's the favourite doing what favourites do.",
      "The money looks right so far. {a} is travelling well.",
      "The favourite hits the front, and it looks easy.",
    ],
  },
  "colour.lead.outsider": {
    0: [
      "Big price, big heart. {a} is having a go.",
      "{a} has nothing to lose. Why not go for it?",
    ],
    1: [
      "What a run from {a}, {pbp}! Look now!",
      "What a story this could be for {a}!",
      "Nobody fancied {a}, and here we are.",
      "The outsider is having a real go, {pbp}!",
    ],
  },
  "colour.move": {
    0: [
      "Nicely timed. {a} was biding time back there.",
      "{a} has been saving something.",
      "{a} has picked off a few there. Smooth.",
    ],
    1: [
      "{a} is getting into this now, {pbp}.",
      "That's a dangerous run from {a}.",
      "No surprise to me, {pbp}. {a} was waiting.",
    ],
  },
  "colour.gap": {
    0: [
      "{a} is stretching this out, {pbp}.",
      "That's a proper tempo {a} is setting.",
      "The question is whether {a} can keep this up.",
      "{a} has turned this into a test of stamina.",
      "Brave tactics. {a} is daring anybody to follow.",
    ],
    1: ["{a} is pulling clear and loving it."],
  },
  "colour.surge": {
    0: ["{a} timed that run nicely."],
    1: [
      "{a} has been saving that, {pbp}!",
      "Oh, {a} is finishing strongly here.",
      "That's a big turn of foot from {a}.",
      "{a} still has plenty in the tank.",
      "Here comes the late charge from {a}!",
    ],
  },
  "colour.fade": {
    0: [
      "{a} has run out of petrol, {pbp}.",
      "That's the early effort catching up with {a}.",
      "No more gears for {a}, {pbp}.",
      "Tough luck for {a}. The legs have gone.",
      "{a} gave it everything, but that's empty now.",
      "The tank is empty on {a}, I'm afraid.",
    ],
  },
  "pick.lead": {
    1: [
      "And that's your pick, {p}, out in front!",
      "Your pick {p} is leading them!",
      "{p} leads! That's your pick!",
      "Your pick {p} is the one to catch!",
      "Look at that, your pick {p} in front!",
      "Your pick {p} is setting the pace!",
      "Your pick {p} is in front. Keep it there!",
    ],
  },
  "pick.near": {
    0: ["{p}, your pick, is handy in {pp}."],
    1: [
      "Your pick {p} is right there in {pp}.",
      "Keep an eye on your pick {p}, {pp} and travelling well.",
      "Your pick {p} sits {pp}, just {gap} off the lead.",
      "Your pick {p} is {pp} and in the thick of it!",
      "{p} is {pp}. That's your pick, and it's in this!",
    ],
  },
  "pick.mid": {
    0: [
      "Your pick {p} is {pp}, {gap} off the lead.",
      "{p}, your pick, sits {pp} with work to do.",
      "Your pick {p} is in {pp}, biding time.",
      "Your pick {p}, {pp} for now, {gap} back.",
      "{p} is {pp}. Your pick still has time.",
    ],
    1: ["Your pick {p} is {pp}. Time to make a move, {p}!"],
  },
  "pick.back": {
    0: [
      "Your pick {p} is {pp}, plenty still to do.",
      "{p}, your pick, is back in {pp}, needing a big run.",
      "Your pick {p} sits {pp}, {gap} off the pace.",
      "Your pick {p} has a mountain to climb from {pp}.",
    ],
    1: [
      "Come on, {p}! Your pick is {pp}.",
      "Your pick {p} is {pp}. Time to wake up, {p}!",
    ],
  },
  "pick.won": {
    2: [
      "And your pick {p} has done it!",
      "Your pick {p} wins! Great call!",
      "That's a winner for you with {p}!",
      "Yes! Your pick {p}!",
      "Your pick {p}, first past the post!",
      "{p} wins, and so do you!",
    ],
  },
  "pick.placed": {
    0: [
      "{p}, your pick, finishes {pp}. Well run.",
      "Your pick {p} comes home {pp}.",
      "{p} finishes {pp}. Your pick gave it a real go.",
    ],
    1: [
      "Your pick {p} ran a fine race to finish {pp}.",
      "{p}, your pick, home in {pp}. Not bad at all.",
      "Your pick {p} grabs {pp}. Close!",
    ],
  },
  "pick.lost": {
    0: [
      "Your pick {p} finished {pp}. Better luck next race.",
      "Not your day: your pick {p} came home {pp}.",
      "Your pick {p} came home {pp}.",
      "{p}, your pick, finishes {pp}. Next time.",
      "Your pick {p} ends up {pp}. Plenty more races to come.",
      "{p} finishes {pp}. Shake it off, new race soon.",
    ],
  },
};

export const { lines: RACE_LINES, tiers: RACE_TIERS } = tiered(RACE_BANK);
