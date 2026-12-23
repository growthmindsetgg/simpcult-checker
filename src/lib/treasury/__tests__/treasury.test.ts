import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeFunctionData, encodePacked, getAddress, parseAbi, parseEther, size, slice, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { multiSendAbi } from "../abi";
import { actionCall, addSigner, carryOut, changeMainWallet, compareVotes, coSigners, describe, KIND, marks, NO_ACTION, parseAddress, parseAmount, parseArtwork, removeSigner, replaceSigner, sendMon, sendNft, sendToken, setArtwork, splitBatch, testCall, worst, type DaoAction } from "../actions";
import { checkCalls, checkTx } from "../check";
import { launchOf, launchTx, launcherAddress, readLaunchTx } from "../launcher";
import { MULTISEND_CALL_ONLY, canonical, packSignatures, safeTxHash, safeTxSigner, safeTypedData, toSafeTx, type Call } from "../safe";
import { TOKENS } from "../tokens";
import { fromWire, keyMessage, provesKey, toWire } from "../wire";

const a = (n: number) => getAddress(`0x${n.toString(16).padStart(40, "0")}`);
const main = privateKeyToAccount(generatePrivateKey());
const second = privateKeyToAccount(generatePrivateKey());
const backup = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const treasury = a(0x7e);
const nft = getAddress("0xd8830709f8527033e03f44217ad093624997e60f");
const guard = a(0x90);
const dao = a(0xda);
const ctx = { treasury, guard, dao, nft, mainWallet: main.address };
const settings = { mainWallet: main.address, secondKey: second.address, backupKey: zeroAddress, nft, keep: 50n, salt: zeroHash };
const signers = { treasury, guard, mainWallet: main.address, owners: [main.address, second.address] };
const say = (...calls: Call[]) => describe(toSafeTx(calls, 0n), ctx);

test("the launch transaction reads back as the settings it was made from, and nothing else does", () => {
  const tx = launchTx(settings);
  assert.deepEqual(readLaunchTx({ to: tx.to, input: tx.data }), settings);
  assert.equal(readLaunchTx({ to: a(1), input: tx.data }), null);
  assert.equal(readLaunchTx({ to: tx.to, input: `${tx.data}00` }), null);
  const other = `${tx.data.slice(0, 200)}${tx.data[200] === "0" ? "1" : "0"}${tx.data.slice(201)}` as Hex;
  assert.equal(readLaunchTx({ to: tx.to, input: other }), null, "one changed digit of the code");
  assert.notEqual(launcherAddress(settings), launcherAddress({ ...settings, secondKey: backup.address }));
});

test("every address of a treasury follows from its settings", () => {
  // read off the chain in a rehearsal, where the real launcher made them
  const l = launchOf({
    mainWallet: "0xE9981d603496830249c05611e45dF3A207449a22",
    secondKey: "0xc70ee04ae6c02265fFD9E01bC84417860C1EDcDa",
    backupKey: "0x8A4af01e22b112CAAEB3dfDCfF095b27F9AB83AA",
    nft,
    keep: 50n,
    salt: "0x3253d883e683e83aa7527053c43f8b230fb97ca17563720df26beede1d3376b7",
  });
  assert.equal(l.launcher, "0x207481a94f3667356Eee8B194dee40828A6C9E68");
  assert.equal(l.treasury, "0x80a78F916204Cf1B03C9b78fD3BC790B6ccB877c");
  assert.equal(l.guard, "0x93E96D41D46D8fb72D97322f4193a82b72987212");
  assert.equal(l.dao, "0x038E3a7fDF5a74b038AA0CC88FA23aed2D4B003F");
  assert.equal(l.mover, "0xD4fb88c3efAe452eBb2709d60bD1dbDF77D656b0");
});

test("a signature is good for one transaction of one treasury only", async () => {
  const tx = toSafeTx([sendMon(a(5), parseEther("1"))], 3n);
  const sig = await second.signTypedData(safeTypedData(treasury, tx));
  assert.equal(await safeTxSigner(treasury, tx, sig), second.address);
  for (const other of [{ ...tx, value: 2n }, { ...tx, to: a(6) }, { ...tx, nonce: 4n }, { ...tx, operation: 1 as const }]) {
    assert.notEqual(await safeTxSigner(treasury, other, sig), second.address);
    assert.notEqual(safeTxHash(treasury, other), safeTxHash(treasury, tx));
  }
  assert.notEqual(await safeTxSigner(a(0x7f), tx, sig), second.address);
});

test("two signatures go in, lowest address first, the main wallet's always one of them", async () => {
  const owners = [main, second, backup];
  const t = { mainWallet: main.address, owners: owners.map((o) => o.address) };
  const tx = toSafeTx([testCall(treasury)], 0n);
  const signed = await Promise.all(owners.map(async (o) => ({ signer: o.address, signature: await o.signTypedData(safeTypedData(treasury, tx)) })));

  assert.equal(packSignatures(t, []), null);
  assert.equal(packSignatures(t, [signed[0]]), null, "the main wallet alone");
  assert.equal(packSignatures(t, [signed[1], signed[2]]), null, "the other two without the main wallet");
  assert.equal(packSignatures(t, [signed[0], signed[0]]), null, "the main wallet does not count twice");
  assert.equal(packSignatures(t, [signed[0], { signer: stranger.address, signature: signed[1].signature }]), null, "a stranger's does not count");

  const pack = packSignatures(t, signed)!;
  assert.equal(size(pack), 130);
  const who = [await safeTxSigner(treasury, tx, slice(pack, 0, 65)), await safeTxSigner(treasury, tx, slice(pack, 65, 130))];
  assert.ok(who.includes(main.address));
  assert.ok(BigInt(who[0]) < BigInt(who[1]));

  assert.equal(packSignatures(t, [signed[0], signed[1]], [backup.address]), null, "it has to be the backup key");
  const withBackup = packSignatures(t, signed, [backup.address])!;
  const pair = [await safeTxSigner(treasury, tx, slice(withBackup, 0, 65)), await safeTxSigner(treasury, tx, slice(withBackup, 65, 130))];
  assert.ok(pair.includes(backup.address) && pair.includes(main.address));
});

test("a signature ending in 0 or 1 is put right, others are refused", () => {
  const body = "11".repeat(64);
  assert.equal(canonical(`0x${body}00`), `0x${body}1b`);
  assert.equal(canonical(`0x${body}1c`), `0x${body}1c`);
  assert.throws(() => canonical(`0x${body}05`));
  assert.throws(() => canonical(`0x${body}`));
});

test("a batch reads back as the calls it was made from", () => {
  const calls = [sendMon(a(5), 7n), sendNft(nft, treasury, a(6), 42n), testCall(treasury)];
  const tx = toSafeTx(calls, 0n);
  assert.equal(tx.operation, 1);
  assert.equal(tx.to, MULTISEND_CALL_ONLY);
  assert.deepEqual(splitBatch(tx.data), calls);
  assert.equal(splitBatch(`${tx.data}00`), null, "bytes after the end");
  assert.equal(splitBatch("0x"), null);
  const multi = (packed: Hex) => encodeFunctionData({ abi: multiSendAbi, functionName: "multiSend", args: [packed] });
  const one = encodePacked(["uint8", "address", "uint256", "uint256", "bytes"], [0, a(5), 1n, 0n, "0x"]);
  assert.equal(splitBatch(multi(slice(one, 0, 84))), null, "cut short");
  assert.equal(splitBatch(multi(`0x01${one.slice(4)}`)), null, "a delegatecall inside");
  assert.equal(splitBatch(multi(encodePacked(["uint8", "address", "uint256", "uint256"], [0, a(5), 0n, 2n ** 255n]))), null, "an impossible length");
});

test("ordinary payments are said plainly, with the full address", () => {
  const usdc = TOKENS.find((t) => t.symbol === "USDC")!;
  assert.deepEqual(say(sendMon(a(5), parseEther("1.5"))), [{ tone: "plain", text: `Send 1.5 MON to ${a(5)}.` }]);
  const [t] = say(sendToken(usdc.address, a(5), 2_500_000n));
  assert.equal(t.tone, "plain");
  assert.match(t.text, /^Send 2\.5 USDC to 0x0{39}5\./);
  assert.deepEqual(say(sendNft(nft, treasury, a(5), 7n)), [{ tone: "plain", text: `Send Simp Cult NFT #7 to ${a(5)}.` }]);
  assert.equal(say(testCall(treasury))[0].tone, "plain");
  assert.equal(say(setArtwork(nft, "ipfs://abc/"))[0].tone, "warn");
  assert.equal(say(sendToken(a(0x99), a(5), 1n))[0].tone, "warn", "an unlisted token");
  const vote = say(...carryOut(dao, 4n, sendMon(a(5), 1n)));
  assert.equal(vote.length, 2);
  assert.match(vote[0].text, /vote #4/);
});

const three = { ...signers, owners: [main.address, second.address, backup.address] };

test("everything that could give the treasury away is a danger", () => {
  const abi = parseAbi([
    "function approve(address,uint256)",
    "function setApprovalForAll(address,bool)",
    "function transferOwnership(address)",
    "function renounceOwnership()",
    "function lockURI(string)",
    "function setGuard(address)",
    "function enableModule(address)",
    "function changeThreshold(uint256)",
    "function setFallbackHandler(address)",
    "function permit(address,address,uint256,uint256,uint8,bytes32,bytes32)",
    "function safeTransferFrom(address,address,uint256,bytes)",
    "function transferFrom(address,address,uint256)",
  ]);
  const call = (to: Address, functionName: string, args: unknown[] = []): Call => ({ to, value: 0n, data: encodeFunctionData({ abi, functionName, args } as never) });
  const bad: Call[] = [
    call(TOKENS[0].address, "approve", [a(5), 1n]),
    call(nft, "setApprovalForAll", [a(5), true]),
    call(nft, "transferOwnership", [a(5)]),
    call(nft, "renounceOwnership"),
    call(nft, "lockURI", ["forever"]),
    call(treasury, "setGuard", [zeroAddress]),
    call(treasury, "enableModule", [a(5)]),
    call(treasury, "changeThreshold", [1n]),
    call(treasury, "setFallbackHandler", [a(5)]),
    call(a(5), "permit", [a(1), a(2), 1n, 1n, 27, zeroHash, zeroHash]),
    call(nft, "safeTransferFrom", [treasury, a(5), 1n, "0x"]),
    call(nft, "safeTransferFrom", [a(3), a(5), 1n, "0x"]),
    call(nft, "transferFrom", [treasury, a(5), 1n]),
    ...addSigner(signers, backup.address),
    ...replaceSigner(three, second.address, a(0x77)),
    ...removeSigner(three, second.address),
    ...changeMainWallet(signers, second.address),
    { to: a(5), value: 0n, data: "0x12345678" },
    { to: a(5), value: 1n, data: sendToken(a(5), a(6), 1n).data },
    { ...sendNft(nft, treasury, a(5), 7n), data: `${sendNft(nft, treasury, a(5), 7n).data}00` },
  ];
  for (const c of bad) assert.equal(worst(say(c)), "danger", JSON.stringify(describe({ ...c, operation: 0 }, ctx)));
  // one bad line inside a batch of good ones still shows
  assert.equal(worst(say(sendMon(a(5), 1n), bad[1])), "danger");
  // a delegatecall to anything else, or a list that can't be read
  assert.equal(worst(describe({ to: a(5), value: 0n, data: "0x", operation: 1 }, ctx)), "danger");
  assert.equal(worst(describe({ to: MULTISEND_CALL_ONLY, value: 0n, data: "0x1234", operation: 1 }, ctx)), "danger");
  // the DAO's and the agent's calls only count at the DAO's and the agent's address
  assert.equal(worst(say({ ...carryOut(a(5), 1n, null)[0] })), "danger");
});

test("a transaction that marks a vote is held against what that vote decided", () => {
  const pay: DaoAction = { ...NO_ACTION, kind: KIND.mon, to: a(5), amount: parseEther("2") };
  const must = actionCall(pay, treasury)!;
  const mark = carryOut(dao, 5n, null)[0];
  const compare = (calls: Call[], ...decided: (DaoAction | null)[]) => compareVotes(toSafeTx(calls, 0n), ctx, decided);
  const tones = (calls: Call[], ...decided: (DaoAction | null)[]) => compare(calls, ...decided).map((l) => l.tone);

  assert.deepEqual(marks(toSafeTx([mark, must], 0n), dao), { ids: [5n], rest: [must] });
  assert.deepEqual(marks(toSafeTx([mark], 0n), a(1)).ids, [], "another contract's marks are not votes here");

  assert.deepEqual(compare([must], pay), [], "nothing to compare without a vote");
  assert.deepEqual(tones(carryOut(dao, 5n, must), pay), ["plain"]);
  assert.deepEqual(tones([mark], NO_ACTION), ["plain"], "a decision has nothing to send");

  assert.deepEqual(tones([mark], pay), ["danger"], "marked, but not paid");
  assert.match(compare([mark], pay)[0].text, /Leaves out what vote #5 decided: Send 2 MON/);
  assert.deepEqual(tones([mark, sendMon(a(6), pay.amount)], pay), ["danger", "danger"], "paid to someone else");
  assert.deepEqual(tones([mark, sendMon(a(5), pay.amount + 1n)], pay), ["danger", "danger"], "another amount");
  assert.deepEqual(tones([mark, must, must], pay), ["danger"], "paid twice");
  assert.deepEqual(tones([mark, must, sendNft(nft, treasury, a(5), 7n)], pay), ["danger"], "something slipped in");
  assert.deepEqual(tones([mark, must], NO_ACTION), ["danger"], "a decision only, with a payment next to it");
  assert.deepEqual(tones([mark, must], null), ["danger"], "nobody could read the vote");
  assert.deepEqual(tones([mark, must]), ["danger"]);

  const other = carryOut(dao, 6n, null)[0];
  assert.deepEqual(tones([mark, must, other, must], pay, pay), ["plain"], "two votes, two payments");
  assert.deepEqual(tones([mark, other, must], pay, pay), ["danger"], "one payment can't stand for two votes");
});

test("what others wrote can't mislead whoever signs", () => {
  const bad = (uri: string) => worst(say(setArtwork(nft, uri)));
  assert.equal(bad("ipfs://QmZUHb1pQQR3KwdPa44BkACG65yKVM2XM9aVGbpVK5CfQd/"), "warn");
  for (const uri of ["", "ipfs://abc", "http://a.example/", "https://a.example/\u202egnp/", "https://\u0430.example/", "hello"]) assert.equal(bad(uri), "danger", uri);

  const real = TOKENS[0];
  const fake = { address: a(0xfa), symbol: `\u202e${real.symbol}`, decimals: 18 };
  const pay = (token: Address) => describe(toSafeTx([sendToken(token, a(5), 10n ** 18n)], 0n), { ...ctx, tokens: [fake, { ...fake, address: real.address }] })[0];
  assert.equal(pay(real.address).tone, "plain", "the list wins over what a page passes in");
  assert.match(pay(real.address).text, new RegExp(` ${real.symbol} to `));
  assert.equal(pay(fake.address).tone, "warn");
  assert.match(pay(fake.address).text, new RegExp(`Send 1 “${real.symbol}” to .* not on this site's list`));
});

test("a token that answers no is not a payment", async () => {
  const said = (data: Hex | undefined) =>
    ({ call: async () => ({ data }), estimateGas: async () => 100n, getGasPrice: async () => 1n, getBalance: async () => parseEther("100"), getCode: async () => "0x" }) as unknown as Parameters<typeof checkTx>[0];
  const no = `0x${"0".repeat(64)}` as Hex;
  const yes = `0x${"0".repeat(63)}1` as Hex;
  const pay = sendToken(a(9), a(5), 1n);
  assert.equal((await checkTx(said(no), main.address, pay)).ok, false);
  assert.equal((await checkTx(said(yes), main.address, pay)).ok, true);
  assert.equal((await checkTx(said("0x"), main.address, pay)).ok, true, "older tokens answer nothing");
  assert.equal((await checkTx(said(no), main.address, sendNft(nft, main.address, a(5), 1n))).ok, true, "only payments are asked");
  assert.match((await checkCalls(said(no), { treasury, guard }, [pay]))!, /refuses this payment/);
  assert.equal(await checkCalls(said(yes), { treasury, guard }, [pay]), null);
});

test("changing signers names the one before it in the list, and refuses what the agent would refuse", () => {
  const [swap] = replaceSigner(three, second.address, stranger.address);
  assert.ok(swap.data.toLowerCase().includes(main.address.slice(2).toLowerCase()), "the one before it");
  assert.throws(() => replaceSigner(three, stranger.address, a(5)));
  assert.throws(() => replaceSigner(three, second.address, main.address));
  assert.throws(() => replaceSigner(three, main.address, stranger.address), "the main wallet is not just swapped");
  assert.throws(() => replaceSigner(signers, second.address, backup.address), "with two signers the new one is added first");
  assert.throws(() => removeSigner(signers, second.address), "two always stay");
  assert.throws(() => removeSigner(three, main.address));
  assert.throws(() => addSigner(signers, second.address));
});

test("whoever signs next to the main wallet has to stay a signer", () => {
  const who = (...calls: Call[]) => coSigners(toSafeTx(calls, 0n), three);
  assert.deepEqual(who(sendMon(a(5), 1n)), [second.address, backup.address]);
  assert.deepEqual(who(...replaceSigner(three, second.address, stranger.address)), [backup.address]);
  assert.deepEqual(who(...removeSigner(three, backup.address)), [second.address]);
  assert.deepEqual(who(sendMon(a(5), 1n), ...removeSigner(three, backup.address)), [second.address], "inside a list too");
  assert.deepEqual(who(...removeSigner(three, backup.address), ...removeSigner(three, second.address)), []);
  assert.deepEqual(who(...removeSigner({ ...three, mainWallet: second.address }, main.address)), [], "the main wallet can't leave");
});

test("a new main wallet has to be a signer already, and to sign for it itself", () => {
  assert.throws(() => changeMainWallet(signers, backup.address));
  assert.throws(() => changeMainWallet(signers, main.address));
  const hand = changeMainWallet(three, second.address);
  assert.deepEqual(hand.map((c) => c.to), [guard]);
  assert.deepEqual(coSigners(toSafeTx(hand, 0n), three), [second.address]);
});

test("typed amounts, addresses and artwork links", () => {
  assert.equal(parseAmount("1.5", 18), parseEther("1.5"));
  assert.equal(parseAmount(" 2 ", 6), 2_000_000n);
  for (const bad of ["", "0", "0.0", "-1", "1e3", "1,5", ".5", "1.", "1.1234567", "0x10", "abc"]) assert.equal(parseAmount(bad, 6), null, bad);
  assert.equal(parseAddress(` ${main.address} `), main.address);
  const typo = main.address.replace(/[a-f]/, (c) => c.toUpperCase());
  if (typo !== main.address) assert.equal(parseAddress(typo), null, "a wrong checksum");
  assert.equal(parseAddress(zeroAddress), null);
  assert.equal(parseArtwork("ipfs://Qm123/"), "ipfs://Qm123/");
  for (const bad of ["ipfs://Qm123", "http://x.com/", "javascript:alert(1)/", "ipfs://a b/", `https://x.com/${"a".repeat(200)}/`]) assert.equal(parseArtwork(bad), null, bad);
});

test("a transaction survives the trip to the server, and odd ones are refused", () => {
  const tx = toSafeTx([sendMon(a(5), 7n), testCall(treasury)], 3n);
  const wire = JSON.parse(JSON.stringify(toWire(tx)));
  assert.equal(safeTxHash(treasury, fromWire(wire)!), safeTxHash(treasury, tx));
  for (const bad of [
    null,
    "x",
    { ...wire, to: "0x12" },
    { ...wire, to: a(5) },
    { ...wire, value: "-1" },
    { ...wire, value: 1 },
    { ...wire, value: "01" },
    { ...wire, value: (1n << 256n).toString() },
    { ...wire, nonce: "1.5" },
    { ...wire, operation: 2 },
    { ...wire, data: "0x123" },
    { ...wire, data: `0x${"00".repeat(9000)}` },
  ]) {
    assert.equal(fromWire(bad), null, JSON.stringify(bad)?.slice(0, 80));
  }
});

test("a new key proves itself for one main wallet", async () => {
  const signature = await second.signMessage({ message: keyMessage(main.address, second.address) });
  assert.equal(await provesKey(main.address, second.address, signature), true);
  assert.equal(await provesKey(main.address, backup.address, signature), false);
  assert.equal(await provesKey(stranger.address, second.address, signature), false);
  assert.equal(await provesKey(main.address, second.address, "0x12"), false);
  const own = await main.signMessage({ message: keyMessage(main.address, main.address) });
  assert.equal(await provesKey(main.address, main.address, own), false, "the main wallet can't be its own second key");
});

test("the token list is clean", () => {
  assert.ok(TOKENS.length > 100);
  assert.equal(new Set(TOKENS.map((t) => t.address)).size, TOKENS.length);
  for (const t of TOKENS) {
    assert.ok(parseAddress(t.address), t.symbol);
    assert.ok(Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 36, t.symbol);
  }
});
