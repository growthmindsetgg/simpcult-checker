// The whole move with the site's own code (src/lib/treasury), on a private copy of Monad that runs
// on this computer. Nothing is sent to the real chain and no real key is used: the copy hands the
// collection to a made-up main wallet first.
//   node --import ./scripts/test-hooks.mjs contracts/test/fork/rehearse.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const PORT = 8571;
const LOCAL = `http://127.0.0.1:${PORT}`;
process.env.NEXT_PUBLIC_MONAD_RPC = process.env.MONAD_RPC = LOCAL; // before the site's modules load

const { concat, createPublicClient, createWalletClient, encodeFunctionData, http, parseAbi, parseEther, formatEther, getAddress, zeroHash } = await import("viem");
const { generatePrivateKey, privateKeyToAccount } = await import("viem/accounts");
const { CHAIN, NFT_ADDRESS } = await import("@/lib/config");
const { simpDaoAbi } = await import("@/lib/abi/simpDao");
const { moverAbi, nftAbi, safeAbi } = await import("@/lib/treasury/abi");
const A = await import("@/lib/treasury/actions");
const { checkTx } = await import("@/lib/treasury/check");
const { findLaunch, readLaunch, readTreasury } = await import("@/lib/treasury/discover");
const { launchOf, launchTx } = await import("@/lib/treasury/launcher");
const { FEW, fewMover, fewMoverTx } = await import("@/lib/treasury/mover");
const { readTokens, sweep } = await import("@/lib/treasury/sweep");
const { TOKENS } = await import("@/lib/treasury/tokens");
const { MULTISEND_CALL_ONLY, packSignatures, safeTypedData, toSafeTx } = await import("@/lib/treasury/safe");
const { currentLaunch } = await import("@/lib/server/treasury");
const chain = createPublicClient({ chain: CHAIN, transport: http(LOCAL, { timeout: 60_000 }) });
// the site's server code asks Monad's own servers when one is slow; here that would mix the real chain into the copy
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => (String(url?.url ?? url).startsWith(LOCAL) ? realFetch(url, init) : Promise.reject(new Error("only the copy may be asked")));

const LIVE_MAIN = "0xbb4d7477A43E26328cF4Cb811dCD6d03e6965786";
const KEEP = 50n;
const say = (ok, text) => console.log(ok ? "  ok " : "  -- ", text);

const anvil = spawn(process.env.ANVIL ?? join(homedir(), ".foundry", "bin", "anvil"), ["--fork-url", "https://rpc.monad.xyz", "--port", String(PORT), "--silent"], { stdio: "ignore" });
const stop = () => anvil.kill();
process.on("exit", stop);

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

const wallet = () => createWalletClient({ account: privateKeyToAccount(generatePrivateKey()), chain: CHAIN, transport: http(LOCAL) });
const [main, second, backup, stranger, friend] = Array.from({ length: 5 }, wallet);
const addr = (w) => w.account.address;
const fund = (...who) => Promise.all(who.map((w) => rpc("anvil_setBalance", addr(w), "0x6b8" + "0".repeat(16))));
await fund(main, stranger); // the second and the backup key hold nothing: signing is free

/** try it the way the site does, then send it with the limit the site picks */
async function send(from, tx) {
  const c = await checkTx(chain, addr(from), tx);
  if (!c.ok) throw new Error(c.why);
  const receipt = await chain.waitForTransactionReceipt({ hash: await from.sendTransaction({ ...tx, gas: c.gas }), pollingInterval: 50 });
  assert.equal(receipt.status, "success");
  return receipt;
}
const nft = (functionName, args = []) => chain.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName, args });
const onNft = (functionName, args) => ({ to: NFT_ADDRESS, data: encodeFunctionData({ abi: nftAbi, functionName, args }) });

// ------------------------------------------------------------ the made-up main wallet takes over
const LIVE_OWNER = await nft("owner"); // the treasury, since 2026-12-24
for (const a of new Set([LIVE_MAIN, LIVE_OWNER])) {
  await rpc("anvil_impersonateAccount", a);
  await rpc("anvil_setBalance", a, "0x6b8" + "0".repeat(16));
}
const sendAs = (from, tx) => rpc("eth_sendTransaction", { from, gas: "0x1c9c380", ...tx });
await sendAs(LIVE_OWNER, onNft("transferOwnership", [LIVE_MAIN]));
assert.equal(await nft("owner"), LIVE_MAIN);
assert.equal(await currentLaunch(), null);
const asked = Date.now();
say(true, "with a normal wallet as the NFT contract's owner the site has no treasury address (null)");

const held = []; // the project's own NFTs, wherever they are by now
for (let from = 1; from <= 421; from += 100) {
  const ids = Array.from({ length: Math.min(100, 422 - from) }, (_, i) => BigInt(from + i));
  const who = await chain.multicall({ allowFailure: false, contracts: ids.map((id) => ({ address: NFT_ADDRESS, abi: nftAbi, functionName: "ownerOf", args: [id] })) });
  ids.forEach((id, i) => [LIVE_MAIN, LIVE_OWNER].includes(who[i]) && held.push({ id, from: who[i] }));
}
const give = parseAbi(["function transferFrom(address from, address to, uint256 id)"]);
for (const a of new Set([LIVE_MAIN, LIVE_OWNER])) await sendAs(a, onNft("setApprovalForAll", [MULTISEND_CALL_ONLY, true]));
const gifts = held.map(({ id, from }) => ({ to: NFT_ADDRESS, value: 0n, data: encodeFunctionData({ abi: give, functionName: "transferFrom", args: [from, addr(main), id] }) }));
await sendAs(LIVE_MAIN, { to: MULTISEND_CALL_ONLY, data: toSafeTx(gifts, 0n).data });
await sendAs(LIVE_MAIN, onNft("transferOwnership", [addr(main)]));
const owned = held.map((x) => x.id);
assert.equal(await nft("balanceOf", [addr(main)]), BigInt(owned.length));

// ------------------------------------------------------------ step 3: create it
const settings = { mainWallet: addr(main), secondKey: addr(second), backupKey: addr(backup), nft: getAddress(NFT_ADDRESS), keep: KEEP, salt: zeroHash };
const launch = launchOf(settings);
const made = await send(main, launchTx(settings));
assert.deepEqual(await readLaunch(chain, launch.launcher), launch);
for (const x of [launch.treasury, launch.guard, launch.dao, launch.mover]) assert.ok(((await chain.getCode({ address: x })) ?? "0x").length > 100);
assert.equal(await findLaunch(chain), null);
say(true, `created where the site said it would be (${made.gasUsed} gas); still null, because it doesn't own the NFT contract yet`);

// ------------------------------------------------------------ step 4: every key signs a test
const state = () => readTreasury(chain, launch);
const signed = (tx, ...who) => Promise.all(who.map(async (w) => ({ signer: addr(w), signature: await w.account.signTypedData(safeTypedData(launch.treasury, tx)) })));
const execTx = (tx, signatures) => ({
  to: launch.treasury,
  data: encodeFunctionData({ abi: safeAbi, functionName: "execTransaction", args: [tx.to, tx.value, tx.data, tx.operation, 0n, 0n, 0n, "0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000000", signatures] }),
});
/** signed on two devices, sent by a third wallet */
async function carry(calls, a, b) {
  const s = await state();
  const tx = toSafeTx(calls, s.nonce);
  const both = packSignatures(s, await signed(tx, a, b));
  assert.ok(both, "both signatures are there");
  return send(stranger, execTx(tx, both));
}
const take = onNft("setApprovalForAll", [launch.mover, true]);
await carry([A.testCall(launch.treasury)], main, second);
const early = await checkTx(chain, addr(main), { to: launch.mover, data: encodeFunctionData({ abi: moverAbi, functionName: "moveToTreasury", args: [owned.slice(0, -50), KEEP] }) });
assert.equal(early.ok, false);
await carry([A.testCall(launch.treasury)], main, backup);
assert.equal((await state()).tested.length, 3);
say(true, `all three keys tested; before that the NFT mover said: "${early.why}"`);

// ------------------------------------------------------------ step 5: the NFT contract
await send(main, onNft("transferOwnership", [launch.treasury]));
assert.deepEqual(await findLaunch(chain), launch);
await new Promise((r) => setTimeout(r, Math.max(0, asked + 30_100 - Date.now()))); // the server looks again after 30 seconds
assert.equal((await currentLaunch())?.treasury, launch.treasury);
const oldOwner = await checkTx(chain, addr(main), onNft("setBaseURI", ["ipfs://x/"]));
assert.equal(oldOwner.ok, false);
say(true, "the treasury owns the NFT contract; currentLaunch() now gives its address; the main wallet can't change the artwork any more");

// ------------------------------------------------------------ the small trial of step 6: 1 MON and one NFT in, and out again
const delegated = await chain.getCode({ address: LIVE_MAIN }); // the live main wallet runs its wallet app's code (EIP-7702) when it is paid
if (delegated) await rpc("anvil_setCode", addr(main), delegated);
const trial = owned.at(-1);
await send(main, A.sendMon(launch.treasury, parseEther("1")));
await send(main, A.sendNft(NFT_ADDRESS, addr(main), launch.treasury, trial));
assert.equal(await nft("ownerOf", [trial]), launch.treasury);
assert.equal(await chain.getBalance({ address: launch.treasury }), parseEther("1"));
const had = await chain.getBalance({ address: addr(main) });
await carry([A.sendMon(addr(main), parseEther("1")), A.sendNft(NFT_ADDRESS, launch.treasury, addr(main), trial)], main, second);
assert.equal(await nft("ownerOf", [trial]), addr(main));
assert.equal((await chain.getBalance({ address: addr(main) })) - had, parseEther("1"));
assert.equal(await chain.getBalance({ address: launch.treasury }), 0n);
for (const k of [second, backup]) assert.equal(await chain.getBalance({ address: addr(k) }), 0n);
say(true, `1 MON and NFT #${trial} went in and came back to the main wallet${delegated ? ", with the live wallet's own code on it" : ""}; the other two keys never held any MON`);

// ------------------------------------------------------------ a stranger pays it, like a customer would
const before = await chain.getBalance({ address: launch.treasury });
const paid = await send(stranger, { to: launch.treasury, data: "0x", value: parseEther("2") });
assert.equal((await chain.getBalance({ address: launch.treasury })) - before, parseEther("2"));
await assert.rejects(chain.call({ account: addr(stranger), to: launch.treasury, value: 1n, gas: 21_000n }));
say(true, `a stranger's plain payment arrives (${paid.gasUsed} gas on this copy, about 41,000 on Monad; 21,000 is too little)`);

// ------------------------------------------------------------ step 7: all NFTs but 50
const small = fewMover(launch);
const move = (mover, ids, keep) => ({ to: mover, data: encodeFunctionData({ abi: moverAbi, functionName: "moveToTreasury", args: [ids, keep] }) });
const allow = (mover, on) => onNft("setApprovalForAll", [mover, on]);
const snapshot = await rpc("evm_snapshot"); // all but 5 at once first, and then as if that had not happened
await send(main, fewMoverTx(launch));
assert.ok(((await chain.getCode({ address: small })) ?? "0x").length > 100, "the second mover is where the site says");
await send(main, allow(small, true));
const big = await send(main, move(small, owned.slice(0, -Number(FEW)), FEW));
assert.equal(await nft("balanceOf", [addr(main)]), FEW);
assert.ok(big.gasUsed < 26_000_000n, "fits into one transaction on Monad, which allows 30 million");
say(true, `all but ${FEW} at once: ${owned.length - Number(FEW)} NFTs in one transaction (${big.gasUsed} gas)`);
await rpc("evm_revert", snapshot);
await send(main, take);
await send(main, { to: launch.mover, data: encodeFunctionData({ abi: moverAbi, functionName: "moveToTreasury", args: [owned.slice(0, -50), KEEP] }) });
await send(main, onNft("setApprovalForAll", [launch.mover, false]));
assert.equal(await nft("balanceOf", [addr(main)]), KEEP);
assert.equal(await nft("balanceOf", [launch.treasury]), BigInt(owned.length) - KEEP);
assert.equal(await nft("isApprovedForAll", [addr(main), launch.mover]), false);
say(true, `${owned.length - 50} NFTs moved, exactly ${KEEP} stayed, the mover's permission is gone`);

// ------------------------------------------------------------ 45 more with the second mover, 5 stay
const rest = owned.slice(-50);
await send(main, allow(launch.mover, true));
assert.equal((await checkTx(chain, addr(main), move(launch.mover, rest.slice(0, 45), FEW))).ok, false, "the first mover never leaves fewer than 50");
await send(main, allow(launch.mover, false));
await send(main, fewMoverTx(launch));
await send(main, allow(small, true));
for (const [who, ids, keep] of [[main, rest.slice(0, 46), 4n], [main, rest.slice(0, 46), FEW], [stranger, rest.slice(0, 45), FEW]]) {
  assert.equal((await checkTx(chain, addr(who), move(small, ids, keep))).ok, false);
}
await send(main, move(small, rest.slice(0, 45), FEW));
await send(main, allow(small, false));
assert.equal(await nft("balanceOf", [addr(main)]), FEW);
assert.equal(await nft("balanceOf", [launch.treasury]), BigInt(owned.length) - FEW);
assert.equal(await nft("isApprovedForAll", [addr(main), small]), false);
say(true, "45 more moved with the second mover, exactly 5 stayed; it refused to leave 4, a wrong count and a stranger");

// ------------------------------------------------------------ everything out of another wallet
const other = wallet();
await fund(other);
const wmon = TOKENS.find((t) => t.symbol === "WMON");
await send(other, { to: wmon.address, data: encodeFunctionData({ abi: parseAbi(["function deposit() payable"]), functionName: "deposit" }), value: parseEther("7") });
await send(main, A.sendNft(NFT_ADDRESS, addr(main), addr(other), rest[49]));
const holds = await readTokens(chain, addr(other), [NFT_ADDRESS]);
assert.deepEqual(holds.map((h) => [h.token.symbol, h.amount]), [["WMON", parseEther("7")]]);
const treasuryHad = await chain.getBalance({ address: launch.treasury });
const otherHad = await chain.getBalance({ address: addr(other) });
const log = [];
const job = {
  client: chain,
  from: addr(other),
  treasury: launch.treasury,
  main: addr(main),
  items: [{ kind: "mon", amount: otherHad }, ...holds.map((h) => ({ kind: "token", ...h })), { kind: "nft", id: Number(rest[49]) }],
  send: async (tx, gas) => assert.equal((await chain.waitForTransactionReceipt({ hash: await other.sendTransaction({ ...tx, gas }), pollingInterval: 50 })).status, "success"),
  on: (key, p) => p === "done" && log.push(key),
  pause: () => rpc("anvil_mine", "0x2"), // the blocks Monad wants to pass before the last 10 MON may go
};
await assert.rejects(sweep({ ...job, from: addr(main) }), /stay with it/, "never out of the main wallet");
assert.deepEqual(await sweep(job), { refused: 0, monKept: false });
assert.deepEqual(log, [`nft${rest[49]}`, wmon.address, "mon"], "MON goes last");
const crumbs = await chain.getBalance({ address: addr(other) });
assert.ok(crumbs < parseEther("0.1"), `${formatEther(crumbs)} MON left`);
assert.ok((await chain.getBalance({ address: launch.treasury })) - treasuryHad > otherHad - parseEther("0.2"));
assert.equal(await nft("ownerOf", [rest[49]]), launch.treasury);
assert.deepEqual(await readTokens(chain, addr(other), []), []);
assert.deepEqual((await readTokens(chain, launch.treasury, [])).map((h) => h.amount), [parseEther("7")]);
say(true, `another wallet emptied: its NFT, 7 WMON and then its MON, ${formatEther(crumbs)} MON left behind`);

// ------------------------------------------------------------ nobody alone
await fund(second, backup); // so that a refusal is about the signatures, not about the fee
const thing = [
  ["MON", A.sendMon(addr(friend), parseEther("1"))],
  ["an NFT", A.sendNft(NFT_ADDRESS, launch.treasury, addr(friend), owned[0])],
  ["the artwork", A.setArtwork(NFT_ADDRESS, "ipfs://x/")],
  ["the NFT contract", { value: 0n, ...onNft("transferOwnership", [addr(friend)]) }],
];
for (const [what, call] of thing) {
  const s = await state();
  const tx = toSafeTx([call], s.nonce);
  for (const who of [[main], [second], [backup], [second, second], [second, backup]]) {
    const list = await signed(tx, ...who);
    assert.equal(packSignatures(s, list), null, "the site has nothing to send");
    const sorted = list.sort((a, b) => (BigInt(a.signer) < BigInt(b.signer) ? -1 : 1));
    const forced = await checkTx(chain, addr(who[0]), execTx(tx, concat(sorted.map((x) => x.signature))));
    assert.equal(forced.ok, false, `${what} with ${who.length} of the wrong signatures`);
  }
}
say(true, "MON, an NFT, the artwork and the NFT contract: refused for main alone, second alone, backup alone, second twice, second + backup");

// ------------------------------------------------------------ a vote, and carrying it out
const holders = new Map();
for (const id of Array.from({ length: 421 }, (_, i) => BigInt(i + 1)).filter((id) => !owned.includes(id))) {
  if (holders.size === 11) break;
  const who = await nft("ownerOf", [id]);
  if (![...holders.keys()].includes(who)) holders.set(who, id);
}
const as = async (who, tx) => {
  await rpc("anvil_impersonateAccount", who);
  await rpc("anvil_setBalance", who, "0x8ac7230489e80000");
  const hash = await rpc("eth_sendTransaction", { from: who, gas: "0x4c4b40", ...tx });
  return (await chain.waitForTransactionReceipt({ hash, pollingInterval: 50 })).status;
};
const onDao = (functionName, args) => ({ to: launch.dao, data: encodeFunctionData({ abi: simpDaoAbi, functionName, args }) });
const [first] = holders;
await rpc("evm_increaseTime", 3600);
await rpc("evm_mine");
const action = { kind: A.KIND.mon, target: "0x0000000000000000000000000000000000000000", to: addr(friend), amount: parseEther("0.5"), uri: "" };
assert.equal(await as(first[0], onDao("propose", [first[1], "Pay a friend", "", action])), "success");
for (const [who, id] of holders) assert.equal(await as(who, onDao("castVote", [1n, true, id])), "success");
assert.equal(await as(first[0], onDao("castVote", [1n, true, first[1]])), "reverted", "one vote per wallet");
assert.equal((await checkTx(chain, addr(stranger), onDao("castVote", [1n, true, first[1]]))).ok, false, "holders only");
await rpc("evm_increaseTime", 3 * 86_400);
await rpc("evm_mine");
await carry(A.carryOut(launch.dao, 1n, A.actionCall(action, launch.treasury)), main, backup);
assert.equal(await chain.getBalance({ address: addr(friend) }), parseEther("0.5"));
say(true, "11 real holders voted, a second vote and a non-holder were refused, main + backup carried the payment out");
console.log(`\nAll of it worked. The treasury holds ${formatEther(await chain.getBalance({ address: launch.treasury }))} MON on the copy.`);
stop();
process.exit(0);
