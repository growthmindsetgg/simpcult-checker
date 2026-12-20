/**
 * The recorded commentary voice's libraries that are deployed (ui/clips.ts): booth → the
 * library's content hash. Written by scripts/voice-pack.mjs when a library is packed into
 * public/voice/<booth>/; a booth not listed has no library, so nothing is fetched for it and its
 * shows are said by the device's own voice. The hash is in every file name, so the files are
 * cached for good (next.config.ts headers) and a new library never mixes with an old one.
 */
export const VOICE_LIBRARY: Readonly<Record<string, string>> = {};
