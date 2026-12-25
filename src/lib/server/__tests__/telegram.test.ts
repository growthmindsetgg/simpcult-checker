import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { freshStores, wallet } from "./harness";

// made-up settings: nothing here leaves the process
const TOKEN = `123456:${"x".repeat(35)}`;
process.env.TELEGRAM_BOT_TOKEN = TOKEN;
process.env.TELEGRAM_WEBHOOK_SECRET = "made_up_for_this_test";
process.env.NEXT_PUBLIC_TELEGRAM_BOT = "test_bot";
process.env.TELEGRAM_GROUP_ID = "-100";

const { getAddress } = await import("viem");
const { bot, botError, canTakeOver, declareHandle, handleOwner, issueCode, removeTelegram, telegramLink } = await import("../telegram");
const { publicClient } = await import("../chain");
const { confirmTelegram, publicNames, syncPublicName, telegramStanding, unconfirmTelegram } = await import("@/lib/points/telegram");
const { store } = await import("@/lib/points/store");
const { K } = await import("@/lib/points/keys");
const webhook = await import("@/app/api/telegram/webhook/route");

const addr = (n: number) => getAddress(wallet(n));

/** what the bot said, and a switch that makes Telegram fail */
const said: string[] = [];
let down = false;
const b = bot();
b.botInfo = { id: 1, is_bot: true, first_name: "t", username: "test_bot" } as unknown as typeof b.botInfo;
b.api.config.use((async (_prev: unknown, method: string, payload: { text?: string }) => {
  if (down) throw Object.assign(new Error(`no answer from https://api.telegram.org/bot${TOKEN}/${method}\nmore`), { token: TOKEN });
  if (payload.text) said.push(payload.text);
  return { ok: true, result: method === "createChatInviteLink" ? { invite_link: "https://t.me/+x" } : {} };
}) as unknown as Parameters<typeof b.api.config.use>[0]);
publicClient.readContract = (async () => 1n) as unknown as typeof publicClient.readContract;

const update = (text: string, id: number, username?: string) => ({
  update_id: 1,
  message: {
    message_id: 1,
    date: 1,
    chat: { id, type: "private" as const, first_name: "t" },
    from: { id, is_bot: false, first_name: "t", ...(username ? { username } : {}) },
    text,
    entities: [{ type: "bot_command" as const, offset: 0, length: text.split(" ")[0].length }],
  },
});
async function tell(text: string, id: number, username?: string) {
  said.length = 0;
  await b.handleUpdate(update(text, id, username));
  return said.join("\n");
}
const log = () => store().lrange<Record<string, unknown>>(K.tgLog(), 0, 9);

describe("a typed handle", () => {
  test("many at once from one wallet: one stays reserved, none after it is removed", async () => {
    const { kv } = freshStores();
    const a = addr(0x51);
    const names = Array.from({ length: 5 }, (_, i) => `teller_${i}a`);
    await Promise.all(names.map((n) => declareHandle(a, n)));
    assert.equal((await kv.keys("tg:handle:")).length, 1);
    const link = await telegramLink(a);
    assert.equal(await handleOwner(link!.handle), a.toLowerCase());
    assert.equal(await removeTelegram(a), true);
    assert.deepEqual(await kv.keys("tg:handle:"), []);
    assert.deepEqual(await kv.keys("tg:busy:"), []);
  });

  test("one nobody goes by any more is free again, one in use is not", async () => {
    const { kv } = freshStores();
    const [a, c] = [addr(0x52), addr(0x53)];
    await declareHandle(a, "teller");
    assert.deepEqual(await declareHandle(c, "teller"), { ok: false, reason: "taken" });
    await kv.set("tg:handle:left_over", a);
    assert.equal((await declareHandle(c, "Left_Over")).ok, true);
    assert.equal(await handleOwner("left_over"), c.toLowerCase());
    assert.equal((await telegramLink(a))?.handle, "teller");
  });

  test("a change that is still running refuses the next one and removes nothing", async () => {
    const { kv } = freshStores();
    const a = addr(0x54);
    await declareHandle(a, "teller");
    await kv.set(`tg:busy:${a.toLowerCase()}`, "other", 10);
    assert.equal(await removeTelegram(a), false);
    assert.equal((await telegramLink(a))?.handle, "teller");
  });
});

describe("the account a handle belongs to", () => {
  test("moves it to its own wallet after confirming in the bot", async () => {
    freshStores();
    const [typed, own] = [addr(0x61), addr(0x62)];
    await declareHandle(typed, "teller");
    await syncPublicName(typed);
    assert.deepEqual(await publicNames([typed]), ["teller"]);
    assert.equal((await telegramStanding(typed)).verified, false, "typed only: never shown as proven");
    assert.equal(await canTakeOver(own, "teller"), true);

    const code = await issueCode(own, "teller", true);
    assert.match(await tell(`/start ${code}`, 7, "Teller"), new RegExp(`${own}[^]*start=${code}`));
    assert.equal((await telegramLink(typed))?.handle, "teller", "nothing moves before the second tap");

    assert.match(await tell(`/start ${code}`, 7, "Teller"), /^verified/);
    assert.equal(await telegramLink(typed), null);
    assert.deepEqual(await publicNames([typed]), [null]);
    assert.equal(await handleOwner("teller"), own.toLowerCase());
    assert.equal((await telegramLink(own))?.method, "bot");
    assert.equal((await telegramStanding(own)).verified, true);
    const [line] = await log();
    assert.equal(line.action, "moved");
    assert.equal(line.to, own.toLowerCase());
    assert.equal(await canTakeOver(typed, "teller"), false, "proven now");
  });

  test("another account can't use that code", async () => {
    freshStores();
    const [typed, own] = [addr(0x63), addr(0x64)];
    await declareHandle(typed, "teller");
    const code = await issueCode(own, "teller", true);
    assert.match(await tell(`/start ${code}`, 8, "somebody"), /bound to @teller/);
    assert.equal((await telegramLink(typed))?.handle, "teller");
    assert.equal(await telegramLink(own), null);
  });

  test("a handle an admin checked in the meantime stays where it is", async () => {
    freshStores();
    const [typed, own] = [addr(0x65), addr(0x66)];
    await declareHandle(typed, "teller");
    const code = await issueCode(own, "teller", true);
    await tell(`/start ${code}`, 9, "teller");
    await confirmTelegram(typed, "admin");
    assert.equal(await canTakeOver(own, "teller"), false);
    assert.match(await tell(`/start ${code}`, 9, "teller"), /couldn't be moved/);
    assert.equal(await handleOwner("teller"), typed.toLowerCase());
    assert.equal(await telegramLink(own), null);
  });

  test("the usual link still takes one tap", async () => {
    freshStores();
    const a = addr(0x67);
    await declareHandle(a, "teller");
    const code = await issueCode(a, "teller");
    assert.match(await tell(`/start ${code}`, 10, "teller"), /^verified/);
    assert.equal((await telegramLink(a))?.method, "bot");
  });
});

test("taking an admin's mark back says who did it", async () => {
  freshStores();
  const a = addr(0x71);
  await declareHandle(a, "teller");
  await confirmTelegram(a, "first");
  await unconfirmTelegram(a, "second");
  const [line] = await log();
  assert.deepEqual([line.action, line.by, line.confirmedBy], ["unconfirm", "second", "first"]);
  await unconfirmTelegram(a, "second");
  assert.equal((await log()).length, 1, "nothing to take back: no line");
});

test("the webhook: a failed update answers 500 and logs one line without the bot's settings", async () => {
  freshStores();
  const req = (secret: string) =>
    new Request("http://localhost/api/telegram/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify(update("/start", 11)),
    });
  const lines: string[] = [];
  const was = console.error;
  console.error = (...a: unknown[]) => void lines.push(a.map((v) => (typeof v === "string" ? v : inspect(v, { depth: 9 }))).join(" "));
  try {
    assert.equal((await webhook.POST(req("made_up_for_this_test"))).status, 200);
    assert.equal((await webhook.POST(req("another"))).status, 401);
    assert.equal(lines.length, 0);
    down = true;
    assert.equal((await webhook.POST(req("made_up_for_this_test"))).status, 500);
  } finally {
    down = false;
    console.error = was;
  }
  assert.equal(lines.length, 1);
  assert.match(lines[0], /update failed/);
  assert.ok(!lines[0].includes("x".repeat(20)), "no token in the log");
  assert.ok(!botError(new Error(`a ${TOKEN} b`)).includes(TOKEN));
});
