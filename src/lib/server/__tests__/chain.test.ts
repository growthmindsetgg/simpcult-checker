import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { createPublicClient } from "viem";
import { servers } from "../chain";

type Say = (method: string) => { status?: number; result?: string; error?: { code: number; message: string } };
const open: Server[] = [];
after(() => open.forEach((s) => s.close()));

/** a small chain server on this machine that answers everything with `say` and counts the questions */
async function rpc(say: Say) {
  const asked: string[] = [];
  const s = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    const list = [JSON.parse(body)].flat() as { id: number; method: string }[];
    const out = list.map((q) => {
      asked.push(q.method);
      return { q, a: say(q.method) };
    });
    res.writeHead(out[0].a.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(out.map(({ q, a }) => ({ jsonrpc: "2.0", id: q.id, ...(a.error ? { error: a.error } : { result: a.result }) }))));
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  open.push(s);
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, asked };
}
const client = (...urls: string[]) => createPublicClient({ transport: servers(urls) });

test("when a server says it is too busy, the next one is asked at once", async () => {
  const busy = await rpc(() => ({ status: 429, error: { code: 429, message: "too many requests" } }));
  const good = await rpc(() => ({ result: "0x2a" }));
  assert.equal(await client(busy.url, good.url).getBlockNumber(), 42n);
  assert.equal(busy.asked.length, 1);
  assert.equal(good.asked.length, 1);
});

test("the others are left alone while the first one answers", async () => {
  const first = await rpc(() => ({ result: "0x7" }));
  const second = await rpc(() => ({ result: "0x8" }));
  assert.equal(await client(first.url, second.url).getBlockNumber(), 7n);
  assert.equal(second.asked.length, 0);
});

test("a contract that says no is an answer: nobody else is asked", async () => {
  const first = await rpc(() => ({ error: { code: 3, message: "execution reverted" } }));
  const second = await rpc(() => ({ result: "0x01" }));
  await assert.rejects(client(first.url, second.url).call({ to: "0x0000000000000000000000000000000000000001", data: "0x" }), /revert/i);
  assert.equal(second.asked.length, 0);
});

test("with every server busy it still fails, after a second round", async () => {
  const busy = await rpc(() => ({ status: 429, error: { code: 429, message: "too many requests" } }));
  const down = await rpc(() => ({ status: 503, error: { code: -32000, message: "down" } }));
  await assert.rejects(client(busy.url, down.url).getBlockNumber());
  assert.equal(busy.asked.length, 2);
  assert.equal(down.asked.length, 2);
});
