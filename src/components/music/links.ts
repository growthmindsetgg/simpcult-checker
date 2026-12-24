/**
 * Pasted song links. A link is only ever read down to a service, a kind and an id, each checked
 * against that service's own shape, and the player's address is built again from those three. Nothing
 * a visitor typed (or something else wrote into localStorage) reaches an iframe's src as it came.
 */

export type Link =
  | { service: "spotify"; type: "track" | "album" | "playlist" | "artist" | "episode" | "show"; id: string }
  | { service: "youtube"; type: "video" | "playlist"; id: string };

const SPOTIFY_TYPES = ["track", "album", "playlist", "artist", "episode", "show"] as const;
type SpotifyType = (typeof SPOTIFY_TYPES)[number];

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
/** playlists anyone can open: a person's own (PL) and an album's (OLAK5uy_). Mixes and "liked" lists don't embed */
const LIST_ID = /^(PL|OLAK5uy_)[A-Za-z0-9_-]{10,60}$/;

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "www.youtube-nocookie.com"]);

const spotify = (type: unknown, id: unknown): Link | null =>
  SPOTIFY_TYPES.includes(type as SpotifyType) && typeof id === "string" && SPOTIFY_ID.test(id) ? { service: "spotify", type: type as SpotifyType, id } : null;
const video = (id: unknown): Link | null => (typeof id === "string" && VIDEO_ID.test(id) ? { service: "youtube", type: "video", id } : null);
const list = (id: unknown): Link | null => (typeof id === "string" && LIST_ID.test(id) ? { service: "youtube", type: "playlist", id } : null);

/** a pasted link (or Spotify's own `spotify:track:…` form), or null when it isn't one we can play */
export function parseLink(text: string): Link | null {
  const raw = text.trim();
  if (!raw || raw.length > 600) return null;

  const uri = /^spotify:([a-z]+):([A-Za-z0-9]+)$/.exec(raw);
  if (uri) return spotify(uri[1], uri[2]);

  let u: URL;
  try {
    // people paste "youtu.be/…" without the https as often as with it
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password || u.port) return null;
  const path = u.pathname.split("/").filter(Boolean);

  if (u.hostname === "open.spotify.com") {
    // /intl-de/track/… is the same song in another language; /embed/track/… is a copied player
    const p = /^(intl-[a-z]{2}(-[a-z]{2})?|embed)$/i.test(path[0] ?? "") ? path.slice(1) : path;
    return p.length === 2 ? spotify(p[0], p[1]) : null;
  }
  if (u.hostname === "youtu.be") return path.length === 1 ? video(path[0]) : null;
  if (YOUTUBE_HOSTS.has(u.hostname)) {
    // a song opened from a playlist carries both: the song is what they were hearing
    if (path[0] === "watch" && path.length === 1) return video(u.searchParams.get("v"));
    if (path[0] === "playlist" && path.length === 1) return list(u.searchParams.get("list"));
    if (path[0] === "embed" && path[1] === "videoseries") return list(u.searchParams.get("list"));
    if (["embed", "shorts", "live"].includes(path[0]) && path.length === 2) return video(path[1]);
  }
  return null;
}

/** a link remembered in localStorage, checked again as strictly as a pasted one */
export function readLink(v: unknown): Link | null {
  if (typeof v !== "object" || v === null) return null;
  const { service, type, id } = v as Record<string, unknown>;
  if (service === "spotify") return spotify(type, id);
  if (service === "youtube") return type === "video" ? video(id) : type === "playlist" ? list(id) : null;
  return null;
}

/** the service's own embedded player for a link */
export function embedSrc(l: Link): string {
  if (l.service === "spotify") return `https://open.spotify.com/embed/${l.type}/${l.id}?theme=0`;
  if (l.type === "playlist") return `https://www.youtube-nocookie.com/embed/videoseries?list=${l.id}&autoplay=1&loop=1&playsinline=1&rel=0`;
  // YouTube loops a single video only when it is also named as its own playlist
  return `https://www.youtube-nocookie.com/embed/${l.id}?autoplay=1&loop=1&playlist=${l.id}&playsinline=1&rel=0`;
}

/** the same song on the service's own site, for when a player can't show it */
export function pageUrl(l: Link): string {
  if (l.service === "spotify") return `https://open.spotify.com/${l.type}/${l.id}`;
  return l.type === "playlist" ? `https://www.youtube.com/playlist?list=${l.id}` : `https://www.youtube.com/watch?v=${l.id}`;
}

export const sameLink = (a: Link | null, b: Link | null) => !!a && !!b && a.service === b.service && a.type === b.type && a.id === b.id;

/** a link in words, when all we have is the link */
export const linkName = (l: Link): string => (l.service === "spotify" ? `Spotify ${l.type === "show" ? "podcast" : l.type === "track" ? "song" : l.type}` : `YouTube ${l.type === "video" ? "song" : "playlist"}`);
