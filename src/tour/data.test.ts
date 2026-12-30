import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_PAGE, BOARD_SLIDES, ECOSYSTEM, FOUNDERS, GALLERY, GALLERY_COLS, MUSEUM_CARDS, OFFICES, PICTURES, PLACES, THINGS, picture } from "./data";
import { PLINTHS } from "./plan";
import { TEAM } from "@/lib/config";

const ALL = [...OFFICES, ...ECOSYSTEM, ...GALLERY, ...MUSEUM_CARDS, ...FOUNDERS];

test("every picture a card asks for is on the image route's list", () => {
  for (const t of ALL) if (t.img) assert.ok(picture(t.img), `${t.id} → ${t.img}`);
});

test("the image route's list lets nothing else through", () => {
  const bad = [null, "", "x", "constructor", "__proto__", "toString", "hasownproperty", "https://example.com/a.png", "//example.com", "../card-1", "card-1/..", "card-1?x=1", "CARD-1", " card-1", "card-1\n", "card-99", "a".repeat(200)];
  for (const id of bad) assert.equal(picture(id), null, JSON.stringify(id));
});

test("pictures come over https from the hosts we chose, with no credentials", () => {
  const hosts = new Set(["i2c.seadn.io", "gateway.pinata.cloud", "ipfs.filebase.io", "ipfs.io", "unavatar.io", "www.google.com"]);
  for (const [id, p] of Object.entries(PICTURES)) {
    assert.ok(p.urls.length > 0, id);
    assert.ok(p.max > 0 && p.max <= 9 * 1024 * 1024, id);
    for (const raw of p.urls) {
      const u = new URL(raw);
      assert.equal(u.protocol, "https:", raw);
      assert.ok(hosts.has(u.hostname), raw);
      assert.equal(u.username + u.password + u.port, "", raw);
    }
  }
});

test("ids are unique and every link is a plain https one", () => {
  const ids = [...ALL.map((t) => t.id), ...PLACES.map((p) => p.id)];
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(THINGS.size, ALL.length);
  for (const t of ALL) {
    assert.ok(t.links.length > 0, t.id);
    for (const l of t.links) assert.equal(new URL(l.url).protocol, "https:", l.url);
  }
  for (const p of PLACES) assert.match(p.href, /^\/games\/[a-z]+$/);
});

test("points: 500 for the two offices, 1000 for each founder, nothing for anyone else", () => {
  assert.deepEqual(OFFICES.map((o) => [o.reward?.target, o.reward?.points]), [["monad", 500], ["categorylabs", 500]]);
  assert.deepEqual(FOUNDERS.map((f) => f.reward?.target), TEAM.map((t) => t.handle.toLowerCase()));
  for (const f of FOUNDERS) assert.equal(f.reward?.points, 1000);
  for (const t of [...ECOSYSTEM, ...GALLERY, ...MUSEUM_CARDS]) assert.equal(t.reward, undefined, t.id);
});

test("Category Labs is @category_xyz, not the other account with its name", () => {
  assert.ok(OFFICES[1].links.some((l) => l.url === "https://x.com/category_xyz"));
  assert.ok(!OFFICES[1].links.some((l) => /x\.com\/categorylabs/i.test(l.url)));
});

test("the walls are full: the board's grid, the frames and the plinths all have something on them", () => {
  assert.equal(BOARD_SLIDES, 2);
    assert.equal(ECOSYSTEM.length, BOARD_PAGE * BOARD_SLIDES, `${ECOSYSTEM.length} apps on slides of ${BOARD_PAGE}`);
  assert.equal(GALLERY.length, GALLERY_COLS * 2);
  assert.equal(new Set(GALLERY.map((g) => g.links[0].url)).size, GALLERY.length);
  for (const g of GALLERY) assert.match(g.links[0].url, /^https:\/\/opensea\.io\/collection\//);
  assert.equal(MUSEUM_CARDS.length, PLINTHS);
  assert.equal(FOUNDERS.length, 4);
});
