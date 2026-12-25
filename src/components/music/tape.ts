/**
 * A song from the visitor's own device. It is read and decoded in their browser and goes nowhere
 * else. Decoding to a buffer (instead of an <audio> tag) loops without a gap, plays through the same
 * volume and ducking as house radio, and needs no `blob:` in the site's media-src.
 *
 * A decoded song is big (about 20 MB a minute at full size), so it is brought down to 32 kHz, 24 on a
 * phone, and very large files are turned away before they're read.
 */
import { cleanName } from "./playlist";

const MB = 1024 * 1024;
/** squeezed formats grow about ten times when decoded; plain ones hardly at all */
const SQUEEZED = 14;
const PLAIN = 70;
const LONGEST = 15 * 60;

export type Tape = { tape: AudioBuffer; name: string } | { trouble: string };

/** why this file can't be played, or null when it's worth reading */
export function refuse(name: string, type: string, size: number): string | null {
  const plain = /^audio\/(x-)?(wav|wave|aiff|flac)$/i.test(type) || /\.(wav|aiff?|flac)$/i.test(name);
  if (!plain && !/^audio\//i.test(type) && !/\.(mp3|m4a|aac|ogg|oga|opus|weba)$/i.test(name)) return "That isn't an audio file. Try an MP3, M4A, WAV, OGG or FLAC.";
  if (size === 0) return "That file is empty.";
  const most = plain ? PLAIN : SQUEEZED;
  return size > most * MB ? `That file is too big to play here. The limit is ${most} MB.` : null;
}

export async function readTape(f: File): Promise<Tape> {
  const no = refuse(f.name, f.type, f.size);
  if (no) return { trouble: no };
  try {
    const phone = window.matchMedia("(pointer: coarse)").matches;
    const desk = new OfflineAudioContext(2, 1, phone ? 24000 : 32000);
    const tape = await desk.decodeAudioData(await f.arrayBuffer());
    if (tape.duration < 0.5) return { trouble: "That file is too short to loop." };
    if (tape.duration > LONGEST) return { trouble: "That file is too long to play here. The limit is 15 minutes." };
    return { tape, name: cleanName(f.name.replace(/\.[a-z0-9]{2,5}$/i, "")) || "Your song" };
  } catch {
    return { trouble: "This browser can't read that file. Try an MP3 or a WAV." };
  }
}
