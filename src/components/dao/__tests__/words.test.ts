import assert from "node:assert/strict";
import { test } from "node:test";
import { answerNames, type Poll } from "@/lib/poll-rules";
import { commas, leader, phoneLines, tabTitle } from "../words";

const poll = (options: string[], counts: number[]): Poll => ({
  id: 1,
  proposer: "0x0000000000000000000000000000000000000001",
  start: 0,
  end: 0,
  state: 0,
  title: "",
  description: "",
  answers: answerNames(options).map((name, i) => ({ name, votes: counts[i] })),
  total: counts.reduce((a, b) => a + b, 0),
  winner: null,
});

test("a tab's title is one short line without hidden characters", () => {
  assert.equal(tabTitle("  Pay the\nartist \u202e "), "Pay the artist");
  assert.equal(tabTitle("\u200b \n"), null);
  const long = tabTitle("Send 25,000 MON from the treasury to the community wallet so that the moderators are paid");
  assert.equal(long, "Send 25,000 MON from the treasury to the community wallet so that the…");
  assert.ok([...long!].length <= 70);
  // one endless word is cut anyway, and an emoji is never cut in half
  assert.equal([...tabTitle("🎁".repeat(100))!].length, 70);
  assert.ok(!tabTitle("🎁".repeat(100))!.includes("\ufffd"));
});

test("amounts get commas and keep every digit", () => {
  assert.equal(commas("999"), "999");
  assert.equal(commas("25000"), "25,000");
  assert.equal(commas("12.00001"), "12.00001");
  assert.equal(commas("1234567.123456789012345678"), "1,234,567.123456789012345678");
});

test("a poll says who is ahead, and when nobody is", () => {
  const days = ["Monday", "Wednesday", "Friday"];
  assert.equal(leader(poll(days, [0, 0, 0])), null);
  assert.equal(leader(poll(days, [2, 4, 1])), "Ahead: 2. Wednesday, 4 of 7");
  assert.equal(leader(poll(days, [3, 0, 3])), "Level: 1 and 3, 3 votes each");
  assert.equal(leader(poll(days, [1, 1, 1])), "Level: 1, 2 and 3, 1 vote each");
  assert.equal(leader(poll(["a", "b", "c", "d", "e"], [1, 1, 1, 1, 1])), "Level: 5 answers, 1 vote each");
});

test("a text's length on a phone counts its line breaks", () => {
  assert.equal(phoneLines("short"), 1);
  assert.equal(phoneLines("a\n\nb"), 3);
  assert.equal(phoneLines("x".repeat(73)), 3);
});
