/**
 * A post whose payout was booked but whose answer got lost: the second try finds that first payout
 * instead of paying again or refusing.
 */
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";

const { freshStores, wallet } = await import("../../server/__tests__/harness");
const { submit } = await import("../submissions");
const { K } = await import("../keys");
const { getBalance } = await import("../ledger");
const { seasonBounds } = await import("../config");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

it("a second try after a lost answer finds the first payout", async (t) => {
  const now = seasonBounds(1).start + 3 * 86_400_000 + 3_600_000;
  t.mock.timers.enable({ apis: ["Date"], now });
  const { pts } = freshStores();
  const a = wallet(0xd1);
  await pts.set(K.owners(), { [a]: [5] });
  await pts.set(K.txCount(a), "60");
  await pts.set(K.xHandle(a), { handle: "simp", verified: true, code: "x", at: 1 });
  await pts.set(K.xOwner("simp"), a);
  // an X post id carries the time it was posted
  const id = ((BigInt(now - 60_000) - 1288834974657n) << 22n).toString();
  globalThis.fetch = async (u) =>
    String(u).includes("oembed")
      ? new Response(JSON.stringify({ author_url: "https://twitter.com/simp", author_name: "S", html: "<blockquote><p>simp</p></blockquote>" }))
      : new Response("no", { status: 500 });
  const apply = pts.apply.bind(pts);
  let lose = 1;
  pts.apply = async (x) => {
    const r = await apply(x);
    if (lose-- > 0) throw new Error("answer lost");
    return r;
  };
  const go = () => submit(a, { kind: "x_post", url: `https://x.com/simp/status/${id}` });

  await assert.rejects(go(), /lost/);
  const first = await getBalance(a);
  assert.ok(first > 0);
  const s = await go();
  assert.equal(await getBalance(a), first);
  assert.equal(s.reward, first);
  await assert.rejects(go(), /already used/);
});
