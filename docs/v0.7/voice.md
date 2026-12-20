# The recorded commentary voice (v0.7)

> **Parked, not merged (2026-12-21).** The owner does not want pre-recorded audio: "Aiden" means its
> American accent and pairing, said live by each device's voices. That shipped in v0.7.0 (branch
> `v0.7-aiden-live`, see `docs/v0.7/voice.md` on main). This branch keeps the recorded-voice player
> in case it is ever wanted.

A pre-recorded take on the owner's choice of **Qwen3-TTS "Aiden"** (the voice lab's best, 7.24): every player would hear the same recordings, with the device voice as the fallback. Not what the owner wanted (see the note above).

## Who says what

| Booth | Play-by-play | Analyst |
|---|---|---|
| Chog Fight (fight night, and the ring walks) | Dutch: **Aiden** | Kat: **Serena** (female) |
| Moncock Fight (boxing) | Graham: **Aiden** | Leon: **Ryan** (male; this booth is two men) |
| Molandak Derby | Rory: **Aiden** | Fiona: **Serena** (female) |

- The energy follows the line: each line is recorded at the tier it was written for
  (0 steady … 3 peak). Steady lines sound conversational; a takeover or a big moment is louder,
  faster and higher.
- The voice instructions per tier, the sampling and the QC are in the voice lab's report,
  `C:\Stella Product\voice-lab\REPORT.md` (outside the repo).

## How it works

1. **Every line carries its template.** `Call.line = { tpl, vars }` holds the template the line was
   dealt from and the values that filled its holes (`commentary/core.ts`, set by the dealer and by
   `boostCall`). The text and timing are unchanged (`commentary-spoken.test.ts`, and the v2 pins
   with the field left out).
2. **The library.** Each booth has its own library in `public/voice/<booth>/`. It holds MP3 sprites
   (every browser plays MP3, iOS included) and a manifest saying:
   - how each template is said, per seat: recorded parts, with holes where the values go;
   - the clips for each value (names, shots, numbers in words…) at the start, middle or end of a line;
   - some lines recorded whole.

   Template ids are FNV-1a of the template's exact text (`ui/clips.ts tplId`).
3. **Packing.** `node scripts/voice-pack.mjs <dir> <booth>` copies a rendered library in.
   - Every file name gets the library's content hash, and the files are cached for good
     (`next.config.ts`).
   - The booth and its hash are recorded in `ui/voiceLibrary.ts`. Only listed booths are ever fetched.
   - It refuses ids that aren't real templates, so a reworded line can't go silent unnoticed.
4. **Playing** (`ui/clips.ts`, `ui/speech.ts`).
   - When a show starts (a round, or Chog's ring walks), `prepareShow` checks whether the library
     can say **every** line of it and its sprites are decoded.
   - If so, the whole show plays from the recordings, through the arena's own audio context (the
     sound switch, the master level), with 12 ms crossfades at the joins.
   - Otherwise the whole show uses the device's voice, as before. The two are never mixed within a show.
   - Recorded lines use the same queue, cut-ins, lateness rule and room cues (duck, swell, sting).
   - A boost line in a recorded show plays from its clips or not at all.
5. **Loading.** The library's manifest is fetched when an arena page opens. Its sprites are decoded
   once the sound is on (after the first tap), so the first show after opening may still use the
   device voice.
6. **Checks.** `voice-library.test.ts` checks every deployed library:
   - it covers every line of real live shows (ring walks and every boost line included);
   - recorded lines fit the time the schedule gives them (hold + the breath after it) for at least 98% of lines.

## Config

| Value | Where | Meaning |
|---|---|---|
| `VOICE_LIBRARY` | `ui/voiceLibrary.ts` | deployed libraries: booth → content hash (written by voice-pack) |
| `NEXT_PUBLIC_VOICE_CLIPS=0` | env | switches the recorded voice off (device voice only) |
| `?voice=clips` | URL, dev only | plays a show the library only partly covers (missing lines skipped), for checking |
| `XFADE_MS = 12` | `ui/clips.ts` | crossfade at each join |
| `/voice/*` Cache-Control | `next.config.ts` | `public, max-age=31536000, immutable` |

## Known limits

- Nobody has listened to it on a real phone yet. The browser pane used for checks plays no sound.
- The Qwen preset voices' source recordings are not documented by the publisher (see the voice lab
  report). The owner chose Aiden knowing that.
- The analyst voices: Serena's listed native language is Chinese, so listen for an accent.
