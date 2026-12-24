import assert from "node:assert/strict";
import { test } from "node:test";
import { embedSrc, pageUrl, parseLink, readLink, type Link } from "../links";
import { ALL_TIME, BUZZING, isGamePage } from "../picks";

const SONG = "46VnIazlvGD1jyy1IygMqz";
const VIDEO = "dQw4w9WgXcQ";
const LIST = "PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";

test("the links people really copy", () => {
  const spotify: Link = { service: "spotify", type: "track", id: SONG };
  for (const t of [`https://open.spotify.com/track/${SONG}`, `  https://open.spotify.com/track/${SONG}?si=abc123&utm_source=x \n`, `open.spotify.com/intl-pt-br/track/${SONG}`, `https://open.spotify.com/embed/track/${SONG}?theme=0`, `spotify:track:${SONG}`])
    assert.deepEqual(parseLink(t), spotify, t);
  assert.deepEqual(parseLink(`https://open.spotify.com/playlist/${SONG}`), { service: "spotify", type: "playlist", id: SONG });

  const video: Link = { service: "youtube", type: "video", id: VIDEO };
  for (const t of [`https://www.youtube.com/watch?v=${VIDEO}`, `https://youtube.com/watch?list=${LIST}&v=${VIDEO}&t=4s`, `https://youtu.be/${VIDEO}?si=zz`, `youtu.be/${VIDEO}`, `https://music.youtube.com/watch?v=${VIDEO}`, `https://m.youtube.com/watch?v=${VIDEO}`, `https://www.youtube.com/shorts/${VIDEO}`, `https://www.youtube.com/embed/${VIDEO}`])
    assert.deepEqual(parseLink(t), video, t);
  assert.deepEqual(parseLink(`https://www.youtube.com/playlist?list=${LIST}`), { service: "youtube", type: "playlist", id: LIST });
});

test("anything else is refused", () => {
  const bad = [
    "",
    "   ",
    "last christmas",
    "javascript:alert(1)",
    `javascript:alert(1)//open.spotify.com/track/${SONG}`,
    `data:text/html,https://open.spotify.com/track/${SONG}`,
    `file:///track/${SONG}`,
    `ftp://open.spotify.com/track/${SONG}`,
    // another site dressed up as one of the two
    `https://open.spotify.com.evil.example/track/${SONG}`,
    `https://evil.example/open.spotify.com/track/${SONG}`,
    `https://open.spotify.com@evil.example/track/${SONG}`,
    `https://me:pw@open.spotify.com/track/${SONG}`,
    `https://open.spotify.com:8443/track/${SONG}`,
    `https://evil.example/?u=https://youtu.be/${VIDEO}`,
    `https://youtube.com.evil.example/watch?v=${VIDEO}`,
    `https://notyoutube.com/watch?v=${VIDEO}`,
    `https://youtu.be.evil.example/${VIDEO}`,
    // the right site, but not a song
    "https://open.spotify.com/",
    `https://open.spotify.com/user/${SONG}`,
    `https://open.spotify.com/track/${SONG}/more`,
    `https://open.spotify.com/track/${SONG}x`,
    "https://open.spotify.com/track/../../logout",
    `https://open.spotify.com/track/${SONG.slice(1)}%22`,
    `spotify:track:${SONG}"onload=alert(1)`,
    "https://www.youtube.com/redirect?q=https://evil.example",
    "https://www.youtube.com/watch",
    `https://www.youtube.com/watch?v=${VIDEO}"><script>`,
    `https://www.youtube.com/watch?v=${VIDEO.slice(1)}%26`,
    "https://www.youtube.com/playlist?list=LL",
    `https://youtu.be/${VIDEO}/x`,
    `https://open.spotify.com/track/${SONG}?${"a".repeat(700)}`,
  ];
  for (const t of bad) assert.equal(parseLink(t), null, t);
});

test("what is remembered is checked again before it's used", () => {
  assert.deepEqual(readLink({ service: "spotify", type: "track", id: SONG, extra: "x" }), { service: "spotify", type: "track", id: SONG });
  for (const v of [null, 4, "x", [], {}, { service: "spotify", type: "track", id: `${SONG}?x` }, { service: "spotify", type: "../x", id: SONG }, { service: "youtube", type: "track", id: VIDEO }, { service: "evil", type: "video", id: VIDEO }, { service: "youtube", type: "video", id: { toString: () => VIDEO } }])
    assert.equal(readLink(v), null, JSON.stringify(v));
});

test("a player's address is always on the service's own site", () => {
  const links: Link[] = [
    { service: "spotify", type: "track", id: SONG },
    { service: "youtube", type: "video", id: VIDEO },
    { service: "youtube", type: "playlist", id: LIST },
  ];
  for (const l of links) {
    const u = new URL(embedSrc(l));
    assert.equal(u.origin, l.service === "spotify" ? "https://open.spotify.com" : "https://www.youtube-nocookie.com");
    assert.match(u.pathname, /^\/embed\//);
    // and the page we send people to is read back as the same song
    assert.deepEqual(parseLink(pageUrl(l)), l);
  }
});

test("the two lists hold real-looking, different songs", () => {
  assert.ok(BUZZING.length >= 5 && BUZZING.length <= 10);
  assert.equal(ALL_TIME.length, 10);
  const all = [...BUZZING, ...ALL_TIME];
  assert.equal(new Set(all.map((p) => p.id)).size, all.length);
  for (const p of all) assert.ok(p.title && p.artist && readLink({ service: "spotify", type: "track", id: p.id }), p.title);
});

test("Spotify and YouTube stay out of the games, not out of the list of games", () => {
  for (const p of ["/games/slot", "/games/live", "/games/roulette/", "/tour", "/tour/x"]) assert.equal(isGamePage(p), true, p);
  for (const p of ["/", "/games", "/games/", "/portal", "/dao", "/tournament", null]) assert.equal(isGamePage(p), false, String(p));
});
