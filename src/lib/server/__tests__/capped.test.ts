import test from "node:test";
import assert from "node:assert/strict";
import { readCapped, readStart } from "../capped";

/** an answer that never ends, and how many pieces of it were asked for */
function endless() {
  const told = { pieces: 0, stopped: false };
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      told.pieces++;
      c.enqueue(new Uint8Array(1_000).fill(120));
    },
    cancel() {
      told.stopped = true;
    },
  });
  return { told, response: new Response(body) };
}

test("an answer is read whole up to its size, letters cut between two pieces included", async () => {
  assert.equal(await readCapped(new Response("x".repeat(100)), 100), "x".repeat(100));
  assert.equal(await readCapped(new Response(null), 100), "");
  const bytes = new TextEncoder().encode("a€b");
  const split = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(bytes.slice(0, 2));
      c.enqueue(bytes.slice(2));
      c.close();
    },
  });
  assert.equal(await readCapped(new Response(split), 100), "a€b");
});

test("a longer one is an error, and the rest of it is never read", async () => {
  await assert.rejects(readCapped(new Response("x".repeat(101)), 100), /longer than 100/);
  const { told, response } = endless();
  await assert.rejects(readCapped(response, 5_000), /longer than 5000/);
  assert.ok(told.pieces < 10, `${told.pieces} pieces`);
  assert.ok(told.stopped);
});

test("the start of a long answer can be had on its own", async () => {
  assert.deepEqual(await readStart(endless().response, 1_500), { text: "x".repeat(1_500), more: true });
  assert.deepEqual(await readStart(new Response("short"), 1_500), { text: "short", more: false });
});
