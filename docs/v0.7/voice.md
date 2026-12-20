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
  - So the surge and peak pitches were raised a little in every booth (race 1.14/1.26, fight night
    1.14/1.32, boxing 1.16/1.30), while loudness and pace are unchanged and stay inside the time
    budget.

## What each player hears

Live device voices differ by device, so **they can't sound identical for everyone**. What the
voice lists in the tests give:

| Device / browser | Lead | Kat / Fiona | Leon |
|---|---|---|---|
| Edge on Windows | Andrew (or Guy on older lists), natural, American | Ava (or Aria) | Guy (or Christopher, or Ryan) |
| Chrome on Windows | Google UK English Male: the only natural man there is British; Chrome's American voice is a woman's | Google US English (American) | the lead's voice, said lower |
| iPhone / iPad (Safari) | Aaron (American) | Samantha | Daniel (British: the only other man) |
| Mac (Safari) | Alex | Samantha | Daniel |

Edge has the most human voices. A device with no English voice shows the ticker only, as before.

## Config

| Value | Where | Meaning |
|---|---|---|
| `VOICES.langs` | `ui/delivery.ts` | accents, most wanted first (`en-us` first) |
| `VOICES.lead` | `ui/delivery.ts` | the lead voice's names, nearest Aiden first |
| `VOICES.analyst.female` / `.male` | `ui/delivery.ts` | the analysts' names, best first |
| `DELIVERY.wrongGender` / `sameAsPartner` / `sharedPitch` | `ui/delivery.ts` | unchanged |
| booth `tiers[2..3].pitch` | `ui/delivery.ts` | the raised surge and peak pitches |

`DELIVERY.takenPenalty` is gone: booths no longer avoid each other's voice.

## Not done

- A recorded-voice player was built and tested, then parked on the `v0.7-voice` branch when the
  owner said no pre-recording. It isn't merged.
- Nobody has listened on a real device yet. The test browser has no voices.
