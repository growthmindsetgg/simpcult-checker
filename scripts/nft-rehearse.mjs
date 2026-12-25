// The whole NFT update on a private copy of Monad on this computer: the real collection, treasury and agent,
// with made-up signers in place of the real ones. Nothing reaches the real chain and no real key is used.
// Afterwards the copy is put back the way it was.
//   anvil --fork-url https://rpc.monad.xyz --chain-id 143 --port 8545
//   node --import ./scripts/test-hooks.mjs scripts/nft-rehearse.mjs
import assert from "node:assert/strict";

const LOCAL = "http://127.0.0.1:8545";
process.env.NEXT_PUBLIC_MONAD_RPC = process.env.MONAD_RPC = LOCAL; // before the site's modules load
// the site's server code asks Monad's own servers when one is slow; here that would mix the real chain into the copy
const realFetch = globalThis.fetch;
globalThis.fetch = (url, init) => (String(url?.url ?? url).startsWith(LOCAL) ? realFetch(url, init) : Promise.reject(new Error("only the copy may be asked")));

const { createPublicClient, createWalletClient, encodeFunctionData, getAddress, http, pad, parseAbi, parseEventLogs, toHex, zeroAddress } = await import("viem");
const { generatePrivateKey, privateKeyToAccount } = await import("viem/accounts");
const { CHAIN, NFT_ADDRESS } = await import("@/lib/config");
const { FIRST_BASE, FOUNDERS, IDS, NFT_BASE } = await import("@/lib/nft/media");
const { MOST_MOVES, updateCalls } = await import("@/lib/nft/update");
const { newArtwork, nftUpdates, noteUpdate } = await import("@/lib/server/nftUpdates");
const { nftAbi, safeAbi } = await import("@/lib/treasury/abi");
const { sendNft, setArtwork, testCall } = await import("@/lib/treasury/actions");
const { checkCalls, checkTx } = await import("@/lib/treasury/check");
const { findLaunch, readTreasury } = await import("@/lib/treasury/discover");
const { MULTISEND_CALL_ONLY, packSignatures, safeTypedData, toSafeTx } = await import("@/lib/treasury/safe");
const { MAX_DATA } = await import("@/lib/treasury/wire");

const chain = createPublicClient({ chain: CHAIN, transport: http(LOCAL, { timeout: 60_000 }) });
const say = (text) => console.log("  ok ", text);
const rpc = async (method, ...params) => {
  const r = await (await fetch(LOCAL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
  if (r.error) throw new Error(`${method}: ${r.error.message}`);
  return r.result;
};
const mined = (hash) => chain.waitForTransactionReceipt({ hash, pollingInterval: 50 });
const wallet = () => createWalletClient({ account: privateKeyToAccount(generatePrivateKey()), chain: CHAIN, transport: http(LOCAL) });
const addr = (w) => w.account.address;
const rich = (who) => rpc("anvil_setBalance", who, "0x6b8" + "0".repeat(16));
/** a transaction from an address nobody here has the key of; only a copy can do that */
async function as(from, tx) {
  await rpc("anvil_impersonateAccount", from);
  await rich(from);
  assert.equal((await mined(await rpc("eth_sendTransaction", { from, gas: "0x4c4b40", ...tx }))).status, "success");
}

assert.match(await rpc("web3_clientVersion"), /^anvil/, "this must be a private copy");
assert.equal(IDS.length, 421);
const launch = await findLaunch(chain);
assert.ok(launch, "the treasury owns the NFT contract");
const { treasury, guard } = launch;
const state = () => readTreasury(chain, launch);
const live = await state();
const [main, second, backup, sender, ...friends] = Array.from({ length: 7 }, wallet);

/** made-up signers take the real ones' places; the treasury's MON stays what it was */
async function swapSigners() {
  const mon = await chain.getBalance({ address: treasury });
  let prev = "0x0000000000000000000000000000000000000001";
  for (const [i, w] of [main, second, backup].entries()) {
    await as(treasury, { to: treasury, data: encodeFunctionData({ abi: safeAbi, functionName: "swapOwner", args: [prev, live.owners[i], addr(w)] }) });
    prev = addr(w);
  }
  await rpc("anvil_setBalance", treasury, toHex(mon));
  await rpc("anvil_setStorageAt", guard, pad("0x0"), pad(addr(main)));
  await rich(addr(sender)); // the signers hold nothing: signing is free
}

const signed = (tx, ...who) => Promise.all(who.map(async (w) => ({ signer: addr(w), signature: await w.account.signTypedData(safeTypedData(treasury, tx)) })));
/** signed on two devices, as the page puts it together; a third wallet can send it */
async function sign(calls, a, b) {
  const s = await state();
  const tx = toSafeTx(calls, s.nonce);
  assert.ok(tx.data.length / 2 < MAX_DATA, "fits on the waiting list");
  const both = packSignatures(s, await signed(tx, a, b));
  assert.ok(both, "both signatures are there");
  return { to: treasury, data: encodeFunctionData({ abi: safeAbi, functionName: "execTransaction", args: [tx.to, tx.value, tx.data, tx.operation, 0n, 0n, 0n, zeroAddress, zeroAddress, both] }) };
}
/** tried the way the site does, then sent with the limit the site picks */
async function send(tx) {
  const c = await checkTx(chain, addr(sender), tx);
  assert.ok(c.ok, c.why);
  const receipt = await mined(await sender.sendTransaction({ ...tx, gas: c.gas }));
  assert.equal(receipt.status, "success");
  return receipt;
}
/** the site says no; sent anyway, the chain says no too */
async function refused(tx) {
  const c = await checkTx(chain, addr(sender), tx);
  assert.equal(c.ok, false);
  assert.equal((await mined(await sender.sendTransaction({ ...tx, gas: 8_000_000n }))).status, "reverted");
  return c.why;
}

/** what the chain says about all 421 */
const all = async (functionName) => {
  const out = [];
  for (let i = 0; i < IDS.length; i += 100) {
    const contracts = IDS.slice(i, i + 100).map((id) => ({ address: NFT_ADDRESS, abi: nftAbi, functionName, args: [BigInt(id)] }));
    out.push(...(await chain.multicall({ allowFailure: false, batchSize: 0, contracts })));
  }
  return out;
};
const look = async () => {
  const { owners, threshold, mainWallet, agentOn } = await state();
  const contract = await chain.readContract({ address: NFT_ADDRESS, abi: nftAbi, functionName: "owner" });
  return { owners: await all("ownerOf"), uris: await all("tokenURI"), rest: { contract, owners, threshold, mainWallet, agentOn, mon: await chain.getBalance({ address: treasury }) } };
};
let before;
/** every address is `base` + number, only `moves` changed hands, and the treasury itself is as it was */
async function proof(base, moves = []) {
  const now = await look();
  const to = new Map(moves.map((m) => [m.id, m.to]));
  assert.deepEqual(now.uris, IDS.map((id) => base + id));
  assert.deepEqual(now.owners, before.owners.map((o, i) => to.get(i + 1) ?? o));
  assert.deepEqual(now.rest, before.rest);
}
const transfers = (receipt) =>
  parseEventLogs({ abi: parseAbi(["event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"]), logs: receipt.logs })
    .filter((l) => l.address.toLowerCase() === NFT_ADDRESS.toLowerCase())
    .map((l) => ({ id: Number(l.args.tokenId), from: l.args.from, to: l.args.to }));
/** run it, then put the copy back */
async function chapter(run) {
  const mark = await rpc("evm_snapshot");
  try {
    await run();
  } finally {
    assert.equal(await rpc("evm_revert", mark), true);
  }
}

await chapter(async () => {
  await swapSigners();
  await send(await sign([testCall(treasury)], main, second));
  await send(await sign([testCall(treasury)], backup, main));
  assert.equal((await state()).tested.length, 3);
  say("made-up signers are in place, and each of the three keys signed a test");

  // the real collection has the new artwork since 25 December 2026: the copy goes back to the first one
  if ((await look()).uris[0] !== FIRST_BASE + 1) await send(await sign([setArtwork(NFT_ADDRESS, FIRST_BASE)], main, second));

  before = await look();
  const held = IDS.filter((id) => before.owners[id - 1] === treasury);
  assert.deepEqual(before.uris, IDS.map((id) => FIRST_BASE + id));
  assert.ok(FOUNDERS.every((id) => held.includes(id)));
  say(`before: 421 NFTs with the first artwork, ${held.length} of them in the treasury, #1 to #3 among them`);

  // the artwork alone
  await chapter(async () => {
    const calls = updateCalls(treasury, true, []);
    assert.equal(await checkCalls(chain, launch, calls), null);
    const tx = await sign(calls, second, main); // the second key first
    const r = await send(tx);
    await proof(NFT_BASE);
    assert.deepEqual(transfers(r), []);
    assert.equal(await newArtwork(), true);
    say(`the artwork alone, second key first: all 421 read ${NFT_BASE}<number>, nobody's NFT moved (${r.gasUsed} gas)`);

    const why = await refused(tx);
    await proof(NFT_BASE);
    say(`the same signed transaction sent again is refused: "${why}"`);

    await send(await sign(calls, main, backup));
    await proof(NFT_BASE);
    say("signed and sent a second time, with the backup key: nothing is different");

    const id = 1 + before.owners.findIndex((o) => o !== treasury && o !== live.mainWallet);
    const { to, data } = sendNft(NFT_ADDRESS, before.owners[id - 1], addr(friends[0]), BigInt(id));
    await as(before.owners[id - 1], { to, data });
    await proof(NFT_BASE, [{ id, to: addr(friends[0]) }]);
    say("a holder can still send an NFT on, and it keeps the new artwork");
  });
  await proof(FIRST_BASE);

  // the artwork and the three gifts, then back again
  await chapter(async () => {
    const smart = await chain.getCode({ address: live.mainWallet }); // a phone wallet may run its app's code (EIP-7702)
    if (smart) await rpc("anvil_setCode", addr(friends[2]), smart);
    const moves = FOUNDERS.map((id, i) => ({ id, to: getAddress(addr(friends[i])) }));
    const calls = updateCalls(treasury, true, moves);
    assert.equal(await checkCalls(chain, launch, calls), null);
    const r = await send(await sign(calls, main, second));
    await proof(NFT_BASE, moves);
    assert.deepEqual(transfers(r), moves.map((m) => ({ id: m.id, from: treasury, to: m.to })));
    say(`artwork and gifts #1 to #3 in one transaction: only those three changed hands${smart ? ", one to a wallet with a smart account" : ""} (${r.gasUsed} gas)`);

    const noted = await noteUpdate(treasury, r.transactionHash);
    assert.deepEqual([noted.base, noted.moves], [NFT_BASE, moves]);
    assert.deepEqual(await nftUpdates(), [noted]);
    say("the site's record, read back from the chain, says exactly that");

    assert.ok(await checkCalls(chain, launch, calls), "the page says no before anybody signs");
    const why = await refused(await sign(calls, main, second));
    await proof(NFT_BASE, moves);
    say(`the same gifts signed a second time are refused as a whole: "${why}"`);

    await send(await sign([setArtwork(NFT_ADDRESS, FIRST_BASE)], main, second));
    await proof(FIRST_BASE, moves);
    await send(await sign(updateCalls(treasury, true, []), main, second));
    await proof(NFT_BASE, moves);
    say("the first artwork can be put back, and the new one again: nothing is locked");
  });
  await proof(FIRST_BASE);

  // the biggest one, and one that can't work
  await chapter(async () => {
    const moves = held.slice(0, MOST_MOVES).map((id, i) => ({ id, to: getAddress(addr(friends[i % 3])) }));
    const r = await send(await sign(updateCalls(treasury, true, moves), backup, main));
    await proof(NFT_BASE, moves);
    say(`the most the page allows, ${MOST_MOVES} NFTs and the artwork at once (${r.gasUsed} gas)`);
  });
  await chapter(async () => {
    const calls = updateCalls(treasury, true, [{ id: 1, to: getAddress(addr(friends[0])) }, { id: 2, to: MULTISEND_CALL_ONLY }]);
    const page = await checkCalls(chain, launch, calls);
    assert.ok(page);
    const why = await refused(await sign(calls, main, second));
    await proof(FIRST_BASE);
    say(`one gift to a contract that takes no NFTs stops all of it. The page, before signing: "${page}" The chain: "${why}"`);
  });
  await proof(FIRST_BASE);
});
assert.deepEqual((await state()).owners, live.owners);
console.log("\nAll of it worked. The copy is back the way it was.");
