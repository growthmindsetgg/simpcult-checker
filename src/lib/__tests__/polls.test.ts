import test from "node:test";
import assert from "node:assert/strict";
import { encodeErrorResult, encodeFunctionData, getAddress, parseAbi, zeroAddress, type Address, type PublicClient } from "viem";
import { simpPollsAbi } from "@/lib/abi/simpPolls";
import { answerNames, POLL_RULES, POLL_STATE, ranked, readAnswers, top, whyNoResult, type Poll } from "@/lib/poll-rules";
import { openPollsTx, pollsAddress } from "@/lib/polls-contract";
import { checkTx } from "@/lib/treasury/check";

const DAO = getAddress("0x66d1ABE82501C7C1d07D51D4E490bb56587ffd80");
const HIDDEN = "\u200b\u200b";

const poll = (votes: number[], over: Partial<Poll> = {}): Poll => ({
  id: 1,
  proposer: zeroAddress,
  start: 0,
  end: 0,
  state: POLL_STATE.active,
  title: "t",
  description: "",
  answers: votes.map((v, i) => ({ name: `A${i}`, votes: v })),
  total: votes.reduce((a, b) => a + b, 0),
  winner: null,
  ...over,
});

test("answers are tidied up, and empty rows left out", () => {
  assert.deepEqual(readAnswers(["  Red ", "", "Dark   blue", HIDDEN, " "]), { answers: ["Red", "Dark blue"] });
  assert.deepEqual(readAnswers(["👩‍🚀 Up", "Down"]), { answers: ["👩‍🚀 Up", "Down"] });
});

test("what is wrong with the answers is said in words", () => {
  const missing = (rows: string[]) => (readAnswers(rows) as { missing?: string }).missing ?? "";
  assert.match(missing(["", ""]), /at least two/);
  assert.match(missing(["Only one", HIDDEN]), /at least two/);
  assert.match(missing(["Yes", "No", "yes "]), /there twice/);
  for (const hidden of ["\u200b", "\u034f", "\ufe00", "\u17b4", "\u{e0100}"]) assert.match(missing(["Yes", `Y${hidden}es`]), /there twice/, "a hidden character doesn't make it another answer");
  assert.match(missing(["Yes", "\u034f", "\ufe0f"]), /at least two/, "nor is one an answer by itself");
  assert.equal(missing(["10 m²", "10 m2"]), "", "these are different to look at");
  assert.match(missing(["ok", "x".repeat(101)]), /too long/);
  assert.match(missing(["ok", "🎉".repeat(26)]), /too long/, "the contract counts bytes");
  assert.equal(missing(["ok", "🎉".repeat(25)]), "");
});

test("as many answers as the contract takes, and not one more", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => `Answer number ${i}`);
  assert.equal((readAnswers(rows(POLL_RULES.answers)) as { answers: string[] }).answers.length, 100);
  assert.match((readAnswers(rows(POLL_RULES.answers + 1)) as { missing: string }).missing, /100 answers at most/);
});

test("every answer starts with its real number, whatever its author wrote", () => {
  assert.deepEqual(answerNames(["Red", "R\u200bed", "Blue", HIDDEN, "\u3164", "\u034f"]), ["1. Red", "2. Red", "3. Blue", "4. (nothing to read)", "5. (nothing to read)", "6. (nothing to read)"]);
  assert.deepEqual(answerNames(["2. Yes", "Yes"]), ["1. 2. Yes", "2. Yes"], "a false number comes after the real one");
  assert.deepEqual(answerNames(["\u202e\u2067Red\nVote for me", "Blue"]), ["1. Red Vote for me", "2. Blue"], "one line each, in reading order");
});

test("ranking, the top and why nothing was decided", () => {
  const p = poll([1, 4, 0, 4]);
  assert.deepEqual(ranked(p).map((a) => a.i), [1, 3, 0, 2]);
  assert.equal(top(p), 4);
  assert.equal(top(poll([0, 0])), 0);
  assert.match(whyNoResult(poll([6, 4])), /Only 10 of the 11/);
  assert.match(whyNoResult(poll([6, 6])), /more than one answer/);
});

test("the polls contract has one address per DAO, and one transaction puts it there", () => {
  const tx = openPollsTx(DAO);
  assert.equal(tx.to.toLowerCase(), "0x4e59b44847b379578588920ca78fbf26c0b4956c");
  assert.equal(tx.data.slice(0, 66), `0x${"0".repeat(64)}`, "no salt");
  assert.ok(tx.data.toLowerCase().endsWith(DAO.slice(2).toLowerCase()), "made for this DAO");
  assert.notEqual(pollsAddress(DAO), pollsAddress(zeroAddress));
  // once it is on Monad this must never change: a new address would hide every vote made so far
  assert.equal(pollsAddress(DAO), "0x4B3cCeF828e0066b59f6fe6E1520df2ec4EfceF9");
});

test("refusals of the polls contract are said in plain words", async () => {
  const refusing = (errorName: "BadOptions" | "NoSuchOption") =>
    ({
      call: async () => {
        throw Object.assign(new Error("execution reverted"), { data: encodeErrorResult({ abi: parseAbi(["error BadOptions()", "error NoSuchOption()"]), errorName }) });
      },
      estimateGas: async () => {
        throw Object.assign(new Error("execution reverted"), { data: encodeErrorResult({ abi: parseAbi(["error BadOptions()", "error NoSuchOption()"]), errorName }) });
      },
      getBalance: async () => 10n ** 21n,
      getGasPrice: async () => 10n ** 11n,
    }) as unknown as PublicClient;
  const tx = { to: pollsAddress(DAO) as Address, data: encodeFunctionData({ abi: simpPollsAbi, functionName: "vote", args: [1n, 9n, 1n] }) };
  const no = async (e: "BadOptions" | "NoSuchOption") => ((await checkTx(refusing(e), DAO, tx)) as { why: string }).why;
  assert.match(await no("NoSuchOption"), /not part of this vote/);
  assert.match(await no("BadOptions"), /2 to 100 answers/);
});
