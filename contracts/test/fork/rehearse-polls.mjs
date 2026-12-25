// Votes with their own answers (contracts/src/SimpPolls.sol), opened and used with the site's own code on a
// private copy of today's Monad that runs on this computer: the real DAO, real holders, nothing sent.
//   node --import ./scripts/test-hooks.mjs contracts/test/fork/rehearse-polls.mjs
// STAY=1 leaves the copy running afterwards, with one vote open and one decided, to look at the pages.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const PORT = 8571;
const LOCAL = `http://127.0.0.1:${PORT}`;
process.env.NEXT_PUBLIC_MONAD_RPC = process.env.MONAD_RPC = LOCAL; // before the site's modules load

const { createPublicClient, encodeFunctionData, http, parseEventLogs } = await import("viem");
const { CHAIN, NFT_ADDRESS } = await import("@/lib/config");
const { simpPollsAbi } = await import("@/lib/abi/simpPolls");
const { nftAbi } = await import("@/lib/treasury/abi");
const { checkTx } = await import("@/lib/treasury/check");
const { openPollsTx, pollsAddress } = await import("@/lib/polls-contract");
const { POLL_STATE } = await import("@/lib/poll-rules");

const DAO = "0x66d1ABE82501C7C1d07D51D4E490bb56587ffd80";
const STRANGER = "0x1111111111111111111111111111111111111111";
const polls = pollsAddress(DAO);
const chain = createPublicClient({ chain: CHAIN, transport: http(LOCAL, { timeout: 60_000 }) });
const say = (text) => console.log("  ok ", text);

const anvil = spawn(process.env.ANVIL ?? join(homedir(), ".foundry", "bin", "anvil"), ["--fork-url", process.env.FORK_URL ?? "https://rpc1.monad.xyz", "--port", String(PORT), "--silent"], { stdio: "ignore" });
process.on("exit", () => anvil.kill());
const rpc = async (method, ...params) => {
  const r = await (await fetch(LOCAL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
  if (r.error) throw new Error(`${method}: ${r.error.message}`);
  return r.result;
};
for (let i = 0; ; i++) {
  try {
    await rpc("eth_chainId");
    break;
  } catch (e) {
    if (i > 100) throw e;
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** try it the way the site does, then send it with the limit the site picks */
async function send(from, tx) {
  await rpc("anvil_impersonateAccount", from);
  await rpc("anvil_setBalance", from, "0x3635c9adc5dea00000");
  const c = await checkTx(chain, from, tx);
  if (!c.ok) throw new Error(c.why);
  const hash = await rpc("eth_sendTransaction", { from, to: tx.to, data: tx.data, gas: `0x${c.gas.toString(16)}` });
  const receipt = await chain.waitForTransactionReceipt({ hash, pollingInterval: 50 });
  assert.equal(receipt.status, "success");
  return receipt;
}
const to = (functionName, args) => ({ to: polls, data: encodeFunctionData({ abi: simpPollsAbi, functionName, args }) });
const read = (functionName, args = []) => chain.readContract({ address: polls, abi: simpPollsAbi, functionName, args });
const refused = async (from, tx, why) => {
  await rpc("anvil_setBalance", from, "0x3635c9adc5dea00000");
  const c = await checkTx(chain, from, tx);
  assert.equal(c.ok, false);
  assert.match(c.why, why);
};

assert.equal(await chain.getCode({ address: polls }), undefined, "not on Monad yet, or this copy is newer than the opening");
const opened = await send(STRANGER, openPollsTx(DAO));
assert.ok(await chain.getCode({ address: polls }));
say(`opened at ${polls} by a wallet nobody knows, ${opened.gasUsed} gas`);

// twelve real holders, each with one NFT; a contract that holds some can't vote, so only plain wallets
const holders = new Map();
for (let id = 1n; holders.size < 12; id++) {
  const who = await chain.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "ownerOf", args: [id] });
  if (!holders.has(who) && !(await chain.getCode({ address: who }))) holders.set(who, id);
}
const list = [...holders];
await rpc("evm_increaseTime", 3600);
await rpc("evm_mine");

const open = async ([who, id], title, options) => {
  const { logs, gasUsed } = await send(who, to("open", [id, title, "Which one do you want?", options]));
  const [made] = parseEventLogs({ abi: simpPollsAbi, eventName: "PollOpened", logs });
  return { id: made.args.id, gasUsed };
};
const hundred = Array.from({ length: 100 }, (_, i) => `Name number ${i + 1} for the next drop`);
const first = await open(list[0], "What should the next drop be called?", hundred);
assert.equal((await read("getPoll", [first.id])).options.length, 100);
say(`a holder opened a vote with 100 answers of their own, ${first.gasUsed} gas`);

await refused(list[0][0], to("open", [list[0][1], "Another", "", ["a", "b"]]), /one proposal a day/i);
await refused(STRANGER, to("open", [list[1][1], "Not a holder", "", ["a", "b"]]), /NFT/);
await refused(list[1][0], to("open", [list[1][1], "One answer", "", ["a"]]), /2 to 100 answers/);
await refused(list[1][0], to("vote", [first.id, 100n, list[1][1]]), /not part of this vote/);
await refused(STRANGER, to("vote", [first.id, 0n, list[1][1]]), /NFT/);
say("refused, in plain words: a second one the same day, someone without an NFT, a single answer, an answer that isn't there");

for (const [i, [who, id]] of list.entries()) await send(who, to("vote", [first.id, i < 7 ? 41n : BigInt(i), id]));
await refused(list[0][0], to("vote", [first.id, 1n, list[0][1]]), /already voted/);
let p = await read("getPoll", [first.id]);
assert.equal(p.state, POLL_STATE.active);
assert.equal(p.counts[41], 7);
await rpc("evm_increaseTime", 3 * 86_400);
await rpc("evm_mine");
p = await read("getPoll", [first.id]);
assert.deepEqual([p.state, Number(p.total), Number(p.winner)], [POLL_STATE.decided, 12, 41]);
await refused(list[1][0], to("vote", [first.id, 1n, list[1][1]]), /over/);
say("12 real holders voted, nobody twice; after 3 days answer 42 won with 7 of 12");

if (process.env.STAY) {
  // the pages compare with this computer's clock, so the open vote starts now as far as the copy can manage
  const second = await open(list[1], "Which game should we build next?", ["Racing", "Card battles", "A dungeon crawler with weekly bosses and a shared treasure room", "Chess"]);
  for (const [i, [who, id]] of list.slice(1, 6).entries()) await send(who, to("vote", [second.id, BigInt(i % 3), id]));
  console.log(JSON.stringify({ polls, open: Number(second.id), decided: Number(first.id), voter: list[8][0], author: list[1][0] }));
  await new Promise(() => {});
}
console.log("\nAll of it worked.");
process.exit(0);
