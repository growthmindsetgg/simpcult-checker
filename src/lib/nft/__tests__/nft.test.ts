import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { getAddress, isAddressEqual, size, zeroAddress } from "viem";
import { NFT_ADDRESS } from "@/lib/config";
import { describe, sendMon, setArtwork } from "@/lib/treasury/actions";
import { toSafeTx } from "@/lib/treasury/safe";
import { oldOnes } from "../chain";
import { checkFiles } from "../check";
import { detailsOf, isCovered } from "../details";
import { FIRST_BASE, FOUNDERS, FOUNDER_STYLE, IDS, NFT_BASE, NFT_HOST, smallOf, traitOf } from "../media";
import { MOST_MOVES, planned, readMoves, readUpdate, updateCalls } from "../update";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const [treasury, friend] = [a(0x111), a(0x222)];
const all = IDS.map((id) => detailsOf(id)!);

test("the NFTs that still show something else are told by their number, and a missing answer is never taken for a yes", async () => {
  const chain = (said: (id: number) => string) =>
    ({ multicall: async ({ contracts }: { contracts: { args: [bigint] }[] }) => contracts.map((c) => said(Number(c.args[0]))) }) as unknown as Parameters<typeof oldOnes>[0];
  assert.deepEqual(await oldOnes(chain((id) => NFT_BASE + id)), []);
  assert.deepEqual(await oldOnes(chain((id) => (id === 7 || id === 421 ? FIRST_BASE : NFT_BASE) + id)), [7, 421]);
  assert.equal((await oldOnes(chain((id) => FIRST_BASE + id))).length, 421);
  await assert.rejects(oldOnes({ multicall: () => Promise.reject(new Error("no answer")) }));
});

test("all 421 have a name, traits, a picture and a video that are really there", () => {
  assert.equal(all.length, 421);
  all.forEach((d, i) => {
    const id = i + 1;
    assert.equal(d.name, `Simp Cult #${id}`);
    assert.ok(d.attributes.length >= 2 && d.attributes.every((t) => t.trait_type && t.value), d.name);
    assert.match(d.background_color, /^[0-9a-f]{6}$/i);
    for (const url of [d.image, d.animation_url]) {
      if (!url) continue;
      assert.ok(url.startsWith(`${NFT_HOST}/nft/v1/`), url);
      assert.ok(existsSync(`public${url.slice(NFT_HOST.length)}`), url);
    }
    assert.ok(existsSync(`public${smallOf(d)}`), smallOf(d));
    assert.equal(!d.animation_url, isCovered(id), d.name);
  });
  assert.equal(detailsOf(0), null);
  assert.equal(detailsOf(422), null);
});

test("the main wallet's five wear the founder style, nobody else does", () => {
  const styled = IDS.filter((id) => traitOf(all[id - 1], "Edition") === FOUNDER_STYLE);
  assert.deepEqual(styled, [86, 87, 88, 89, 90]);
});

test("a founder's portrait is on the site only when its curtain is open", () => {
  for (const id of FOUNDERS) {
    assert.equal(traitOf(all[id - 1], "Edition"), "Legendary 1/1");
    // the portrait has a name of its own: browsers keep the curtain's picture under the old one for a year
    assert.equal(all[id - 1].image, `${NFT_HOST}/nft/v1/${isCovered(id) ? "cover" : "founder"}-${id}.webp`);
    assert.equal(existsSync(`public/nft/v1/founder-${id}.webp`), !isCovered(id));
    assert.equal(existsSync(`public/nft/v1/founder-${id}.mp4`), !isCovered(id));
  }
});

test("no two share a picture or a video, and nobody is named", () => {
  for (const urls of [all.map((d) => d.image), all.flatMap((d) => d.animation_url ?? [])]) assert.equal(new Set(urls).size, urls.length);
  // whose face a founder's mask shows is for them to tell
  assert.deepEqual(IDS.filter((id) => traitOf(all[id - 1], "Face")), []);
});

test("the list of who gets what is read line by line", () => {
  const held = [1, 12, 13, 14];
  const ok = readMoves(`12 ${friend}\n\n #13, ${friend.toLowerCase()} \r\n`, held, treasury);
  assert.deepEqual(ok, { moves: [{ id: 12, to: friend }, { id: 13, to: friend }], problems: [] });

  const bad = (line: string, taken: number[] = []) => readMoves(line, held, treasury, taken).problems.join();
  assert.match(bad("12"), /Line 1/);
  assert.match(bad("12 0x1234"), /full wallet address/);
  assert.match(bad(`500 ${friend}`), /no #500/);
  assert.match(bad(`20 ${friend}`), /isn’t in the treasury/);
  assert.match(bad(`12 ${friend}\n12 ${friend}`), /Line 2.*already/);
  assert.match(bad(`1 ${friend}`, [1]), /already/);
  assert.match(readMoves(`13 ${friend}`, held, treasury, [], [13]).problems.join(), /#13 is in a waiting transaction already/);
  assert.match(bad(`12 ${treasury}`), /own/);
  assert.match(bad(`12 ${NFT_ADDRESS}`), /own/);
  assert.notEqual(bad(`12 ${zeroAddress}`), "");
});

test("one transaction carries the artwork and the gifts, and reads back the same", () => {
  const moves = [{ id: 1, to: friend }, { id: 2, to: a(0x333) }];
  const tx = toSafeTx(updateCalls(treasury, true, moves), 7n);
  assert.deepEqual(readUpdate(tx, treasury), { base: NFT_BASE, moves });
  const lines = describe(tx, { treasury, nft: NFT_ADDRESS }).map((l) => l.text).join("\n");
  assert.ok(lines.includes(NFT_BASE) && lines.includes(friend) && lines.includes("#1"), lines);

  assert.deepEqual(readUpdate(toSafeTx(updateCalls(treasury, true, []), 7n), treasury), { base: NFT_BASE, moves: [] });
  assert.deepEqual(readUpdate(toSafeTx(updateCalls(treasury, false, moves.slice(1)), 7n), treasury), { moves: moves.slice(1) });
  assert.equal(readUpdate(toSafeTx([sendMon(friend, 5n)], 7n), treasury), null);
  // the same function on somebody else's collection doesn't count
  const elsewhere = updateCalls(treasury, true, moves).map((c) => (isAddressEqual(c.to, NFT_ADDRESS) ? { ...c, to: friend } : c));
  assert.equal(readUpdate(toSafeTx(elsewhere, 7n), treasury), null);
});

test("what waits already is planned in, so no change is prepared twice", () => {
  const wait = (nonce: bigint, artwork: boolean, ...ids: number[]) => ({ tx: toSafeTx(updateCalls(treasury, artwork, ids.map((id) => ({ id, to: friend }))), nonce) });
  const read = (on: string, list: { tx: ReturnType<typeof toSafeTx> }[], held?: number[]) => {
    const p = planned(on, list, treasury, held);
    return [p.base, p.ids, p.next?.tx.nonce, p.copies.map((w) => w.tx.nonce)];
  };
  assert.deepEqual(read(FIRST_BASE, []), [FIRST_BASE, [], undefined, []]);

  // the same change three times: the first one counts, and once it is on the others are only copies
  const three = [wait(5n, true), wait(3n, true), wait(4n, true)];
  assert.deepEqual(read(FIRST_BASE, three), [NFT_BASE, [], 3n, [4n, 5n]]);
  assert.deepEqual(read(NFT_BASE, three.filter((w) => w.tx.nonce > 3n)), [NFT_BASE, [], undefined, [4n, 5n]]);

  // gifts after the artwork are a change of their own, the same gift again is not
  assert.deepEqual(read(FIRST_BASE, [wait(3n, true), wait(4n, false, 1, 2), wait(5n, false, 2), wait(6n, false, 2, 3)]), [NFT_BASE, [1, 2, 2, 3], 3n, [5n]]);
  assert.deepEqual(read(NFT_BASE, [wait(4n, true, 1)], [1, 2]), [NFT_BASE, [1], 4n, []]);
  // it has left the treasury already, so the transaction can't run any more; while that isn't known, nothing is said
  assert.deepEqual(read(NFT_BASE, [wait(4n, false, 1)], [2]), [NFT_BASE, [], undefined, [4n]]);
  assert.deepEqual(read(NFT_BASE, [wait(4n, false, 1)]), [NFT_BASE, [1], 4n, []]);

  // the first artwork put back is a change, and so is the new one after it; other transactions don't count
  const back = { tx: toSafeTx([setArtwork(NFT_ADDRESS, FIRST_BASE)], 4n) };
  assert.deepEqual(read(NFT_BASE, [back]), [FIRST_BASE, [], 4n, []]);
  assert.deepEqual(read(NFT_BASE, [back, wait(5n, true)]), [NFT_BASE, [], 4n, []]);
  assert.deepEqual(read(NFT_BASE, [{ tx: toSafeTx([sendMon(friend, 5n)], 4n) }]), [NFT_BASE, [], undefined, []]);
});

test("the biggest update fits in a waiting transaction", () => {
  const moves = Array.from({ length: MOST_MOVES }, (_, i) => ({ id: i + 1, to: friend }));
  assert.ok(size(toSafeTx(updateCalls(treasury, true, moves), 7n).data) <= 8 * 1024);
});

test("the file check finds what is missing", async () => {
  const serve = (broken: Record<string, number>) =>
    (async (url: string, init?: RequestInit) => {
      if (broken[url]) return new Response(null, { status: broken[url] });
      if (init?.method === "HEAD") return new Response(null, { headers: { "content-type": url.endsWith(".mp4") ? "video/mp4" : "image/webp" } });
      return Response.json(all[Number(url.split("/").at(-1)) - 1]);
    }) as typeof fetch;
  const good = await checkFiles(() => {}, serve({}));
  assert.deepEqual([good.done, good.problems, good.running], [421, [], false]);
  const bad = await checkFiles(() => {}, serve({ "/nft/9": 404, "/nft/v1/010.webp": 404, "/nft/v1/011.mp4": 500 }));
  assert.deepEqual(bad.problems.sort(), ["#10: its picture is missing", "#11: its video is missing", "#9: its details are missing"]);
});
