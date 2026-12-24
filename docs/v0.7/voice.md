# The commentary voice: Aiden's accent and pairing, said live (v0.7)

On 2026-12-21 the owner chose **"Aiden"** as the sound of every game. Aiden is the Qwen3-TTS voice
that scored best in the voice lab (7.24). What the owner wants from it is its **accent and its
pairing**, said live by each player's own device voices. There is **no pre-recorded audio**.

## The booths

| Booth | Play-by-play (the lead) | Analyst |
|---|---|---|
| Chog Fight (fight night, ring walks) | Dutch: American man, nearest Aiden | Kat: American woman, warm and calm |
| Moncock Fight (boxing) | Graham: the same lead voice | Leon: a second American man |
| Molandak Derby | Rory: the same lead voice | Fiona: American woman, warm and calm |

- **One lead voice for all games.** Every booth picks the same play-by-play voice: only one game is
  ever on air at a time, and each booth's tone map still sets it apart (pace and pitch by intensity).
- **Aiden's sound** is a sunny, clear-midrange General American man, per the model card. The device
  voices nearest it, best first: Andrew, Brian, Guy, Christopher, Eric, Roger, Steffan (Edge's
  natural voices), then Aaron, Evan, Nathan, Tom, Alex (Apple).
- **The analysts:**
  - The women follow the lab's Serena: warm, calm, never shouting. The voices, best first: Ava,
    Emma, Jenny, Aria, Michelle, Samantha, Allison, Nicky, and Chrome's "Google US English".
  - Leon follows the lab's Ryan: a second, livelier man, never the lead's own voice.
- **Order of preference:**
  - Natural/neural voices always come first (humanness first), whatever their accent.
  - Within a quality class: the seat's gender, then the American accent, then a name from the
    lists above.
- **Energy:**
  - Steady for normal play; takeovers and big moments are higher and faster, called at peak.
  - The voice lab measured that Aiden's excitement comes mostly from **pitch** (about +5 semitones
    at a build, +9 to +11 at a peak); loudness rises only about 2 dB.
  - v0.7 raised the surge and peak pitches for that. v0.7.5 took them back down (next section): a
    device voice pushed that far sounds robotic, and Edge's natural voices ignore pitch anyway.

## What each player hears

Live device voices differ by device, so **they can't sound identical for everyone**. What the
picker gives for typical voice lists (v0.7.5):

| Device / browser | Lead | Kat / Fiona | Leon |
|---|---|---|---|
| Edge on Windows | Andrew Multilingual (or Guy on older lists), natural, American | Ava Multilingual (or Aria) | Guy (or Christopher, or Ryan) |
| Chrome on Windows | Google UK English Male: the only natural man there is British; Chrome's American voice is a woman's | Google US English (American) | the lead's voice, said lower |
| Firefox on Windows | David (a legacy robotic voice: fewer, shorter lines) | Zira | Mark |
| iPhone / iPad (Safari) | Aaron (American) | Samantha | Daniel (British: the only other man) |
| the same, with Apple's Enhanced or Premium voices installed | Evan | Ava | Nathan |
| Mac (Safari) | Alex | Samantha | Daniel |
| Android Chrome, when it lists Google's coded voices | `en-us-x-iom` | `en-us-x-sfg` | `en-us-x-iol` |
| Android Chrome with one voice, or Linux with eSpeak only | that voice | the same, higher | the same, lower |

Edge has the most human voices. A device with no English voice shows the ticker only, as before.

## More human delivery (v0.7.5)

- **Natural limits.** `DELIVERY.limits` caps the pace and pitch per class of voice (natural 0.94 to
  1.2 and 0.92 to 1.12; robotic 0.95 to 1.12 and 0.93 to 1.07). Excitement comes from the words,
  the timing and the crowd, not from a pitch shift.
- **Never read twice the same way.** Each breath group drifts a little in pace, pitch and level
  (`vary`), seeded by its words, so everyone hears the same reading.
- **Words, not symbols.** `forSpeech` turns digits into words ("twenty-nine"), tidies noises ("Ohh"
  to "Oh") and removes symbols. The caption keeps the written line.
- **Real start times.** Network voices take about 0.4 s to start (median measured on 2026-12-23:
  Edge Andrew 362 ms, Google UK Male 380 ms). `speech.ts` measures each voice as the show goes and
  takes that time out of the held breath before a peak.
- **Robotic voices say less.** A device with only legacy voices gets the calls that matter, cut to
  one sentence, with rests between (`plainSpoken`). The captions still show every line.
- **Better picking.** Current names for Edge, Chrome, Android, ChromeOS and Apple. Novelty,
  Eloquence and child voices are never picked, eSpeak only when there is nothing else. The list is
  read again five times in the first 15 s, because Edge and Chrome deliver it in parts.

The line timing (gaps, cut-ins, callbacks) is in `docs/v0.6/commentary.md`, "The natural rhythm".

## The HD voice (prototype, switched off)

A small open neural voice that runs in the browser, on the viewer's own processor. Each line is
made live as the show goes: nothing is recorded, nothing is sent anywhere. The code is in
`src/games/arena/ui/voice/`. **`HD.shipped` is `false`, so no visitor sees the switch or downloads
anything.**

### Why Phonon 31M

| Voice | Licence | Download | Naturalness estimate (1 to 5) | Speed | Verdict |
|---|---|---|---|---|---|
| **Phonon 31M** | Apache-2.0 (runtime MIT or Apache-2.0) | 65 MB, plus 5.6 MB runtime | 3.5 to 3.8 (Sterling, Harper, Easton) | makes 1 s of speech in 0.32 s on one processor thread of the test PC; first sound after 50 ms | used for the prototype |
| Kokoro 82M | Apache-2.0 | 92 MB (q8) | 3.8 to 4.1 | not measured in a browser | a little more natural by the estimate; bigger, no streaming |
| KittenTTS 2 mini | Apache-2.0 | 48 to 83 MB | not measured | not measured | has a "sports announcer" voice, but no browser package |
| Supertonic 3 | OpenRAIL (use limits) | about 398 MB | not measured | not measured | too big |
| Piper | GPL-3.0 engine | about 60 MB a voice | not measured | not measured | licence |
| Windows legacy voices (David, Zira, Hazel) | on the device | 0 | 1.5 to 2.2 | instant | what Firefox on Windows has |

- The naturalness figures are a **computer's estimate** (UTMOSv2 on 13 commentary lines per voice;
  Kokoro and the legacy voices from the voice lab, on its own renders). Nobody has listened.
- Edge's and Google's own voices could not be scored: a browser doesn't hand over their audio. So
  there is **no evidence that the HD voice beats Edge's natural voices**. It should help most in
  Firefox, on Linux and on Windows without natural voices.
- None of these voices has a control for emotion. The HD voice lifts its pace, and the pitch with
  it, by at most 6%.

### How it behaves

- The switch sits under the voice button and says its size. Nothing is fetched before the click.
  It shows progress, can be stopped, and keeps the files in the browser's cache.
- A first unheard line checks that the device keeps up. A line that can't start within 0.7 s is said
  by the device's own voice, and two such lines in a row switch the HD voice off with a reason.
- Three voices: Sterling (every lead), Harper (Kat and Fiona), Easton (Leon).
- Desktop only for now: phones were not measured.
- Checked in headless Chromium on the dev server: a whole live Chog round, 25 lines, none late, no
  holes in the sound, no fallback.

### Before switching it on

1. Listen to it. That is the owner's call.
2. Put the files under `public/voice/phonon/` (or change `HD.base`): `runtime/` (the `phonon-tts`
   0.10.0 package files with its licences), `model/` (`model.q8.gguf`, `tokenizer.json`,
   `config.json`), `voices/` (`sterling`, `harper`, `easton` `.safetensors`).
   - The model is one 64.5 MB file. GitHub warns above 50 MB, and the repo is public.
   - Vercel's Hobby plan allows 100 MB of source files per command-line upload and 100 GB of
     traffic a month: about 1,400 first-time downloads, shared with the rest of the site.
3. Add `'wasm-unsafe-eval'` to the production `script-src` in `next.config.ts`. Tested: without it
   the voice is blocked, with it (and nothing else) it runs.
4. Set `HD.shipped` to `true` in `ui/voice/config.ts` and update the first test in
   `hd-voice.test.ts`.

To work on it locally with the files in place: `localStorage["simp-hd-dev"] = "1"` shows the switch
in development.

## Config

| Value | Where | Meaning |
|---|---|---|
| `VOICES.langs` | `ui/delivery.ts` | accents, most wanted first (`en-us` first) |
| `VOICES.lead` | `ui/delivery.ts` | the lead voice's names, nearest Aiden first |
| `VOICES.analyst.female` / `.male` | `ui/delivery.ts` | the analysts' names, best first |
| `DELIVERY.wrongGender` / `sameAsPartner` / `sharedPitch` | `ui/delivery.ts` | how the two seats get two voices (shared: man 0.9, woman 1.12) |
| booth `tiers` | `ui/delivery.ts` | pace, pitch and level by intensity |
| `DELIVERY.limits` / `vary` / `plain` | `ui/delivery.ts` | natural limits, drift, the robotic-voice diet |
| `HD` | `ui/voice/config.ts` | the HD voice: flag, files, crew, fallback limits |

`DELIVERY.takenPenalty` is gone: booths no longer avoid each other's voice.

## Not done

- A recorded-voice player was built and tested, then parked on the `v0.7-voice` branch when the
  owner said no pre-recording. It isn't merged.
- Nobody has listened on a real device yet. Timings were measured silently in Edge and Chrome on one
  Windows PC. iPhone, Mac and Android picks come from published voice names, not from devices.
