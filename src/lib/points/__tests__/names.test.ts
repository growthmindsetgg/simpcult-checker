import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { freshStores, wallet } from "@/lib/server/__tests__/harness";
import { decodeName, encodeName, nameStanding, nameTitle, NAMES_FROM, type NameParts, type PublicName } from "@/lib/points/names";

/** whose name stands on the site: the linked Telegram, the verified X, or the wallet address */
const { telegramStanding, syncPublicName, publicNames, publicNameInfo, setPublicName, removeHandle, undoRemoveHandle } = await import("@/lib/points/telegram");
const { declareHandle, removeTelegram } = await import("@/lib/server/telegram");
const { store } = await import("@/lib/points/store");
const { kv } = await import("@/lib/server/store");
const { withoutNames } = await import("@/lib/points/mirror");
const { K } = await import("@/lib/points/keys");
const { getAddress } = await import("viem");

const NEW = NAMES_FROM + 1_000;
const OLD = NAMES_FROM - 1_000;
const tg = (at = NEW, more: Partial<NonNullable<NameParts["telegram"]>> = {}) => ({ handle: "teller", at, verified: false, showable: true, ...more });
const x = (at = NEW) => ({ handle: "poster", at });
const say = (p: Partial<NameParts>) => nameStanding({ telegram: null, x: null, pref: null, live: false, ...p });
const at = NEW;

describe("which name stands (nameStanding)", () => {
  test("whichever is linked becomes the name; nothing linked is the wallet address", () => {
    assert.deepEqual(say({}), { shown: null, ask: false });
    assert.deepEqual(say({ telegram: tg() }), { shown: { name: "teller", verified: false, via: "telegram" }, ask: false });
    assert.deepEqual(say({ x: x() }), { shown: { name: "poster", verified: true, via: "x" }, ask: false });
  });

  test("a name linked under the old promise is asked about, never shown on its own", () => {
    assert.deepEqual(say({ telegram: tg(OLD) }), { shown: null, ask: true });
    assert.deepEqual(say({ x: x(OLD) }), { shown: null, ask: true });
    // a new one beside it shows; the old one still doesn't
    assert.equal(say({ telegram: tg(OLD), x: x() }).shown?.via, "x");
  });

  test("the wallet's own choice wins: hidden stays hidden whatever is linked later", () => {
    assert.deepEqual(say({ telegram: tg(), x: x(), pref: { show: false, at } }), { shown: null, ask: false });
    assert.equal(say({ telegram: tg(OLD), x: x(), pref: { show: true, at } }).shown?.name, "teller");
    assert.equal(say({ telegram: tg(), x: x(OLD), pref: { show: false, at, x: true } }).shown?.name, "poster");
  });

  test("a picked name that is gone hands over only to one linked knowing it would show", () => {
    assert.equal(say({ x: x(), pref: { show: true, at } }).shown?.name, "poster");
    assert.deepEqual(say({ x: x(OLD), pref: { show: true, at } }), { shown: null, ask: true });
    assert.deepEqual(say({ pref: { show: true, at } }), { shown: null, ask: false });
  });

  test("two new names: the proven one first, then the one linked first; a live bonus keeps a proven Telegram", () => {
    assert.equal(say({ telegram: tg(NEW), x: x(NEW + 5) }).shown?.via, "x", "X is proven, the Telegram only typed");
    assert.equal(say({ telegram: tg(NEW, { verified: true }), x: x(NEW + 5) }).shown?.via, "telegram");
    assert.equal(say({ telegram: tg(NEW + 5, { verified: true }), x: x(NEW) }).shown?.via, "x");
    assert.equal(say({ telegram: tg(NEW + 5, { verified: true }), x: x(NEW), live: true }).shown?.via, "telegram");
  });

  test("a team handle nobody confirmed never shows", () => {
    assert.deepEqual(say({ telegram: tg(NEW, { showable: false }) }), { shown: null, ask: false });
  });
});

test("the stored form keeps the name and how it was proven", () => {
  const all: PublicName[] = [
    { name: "a_b", verified: false, via: "telegram" },
    { name: "a_b", verified: true, via: "telegram" },
    { name: "a_b", verified: true, via: "x" },
  ];
  for (const n of all) assert.deepEqual(decodeName(encodeName(n)), n);
  assert.equal(encodeName(all[1]), "a_b|v", "the mark already stored for proven Telegram names");
  assert.equal(decodeName(null), null);
  assert.deepEqual(all.map((n) => nameTitle(n)), ["Typed Telegram handle, not verified yet", "Verified Telegram", "Verified X"]);
});

describe("the public names hash", () => {
  const linkX = async (a: string, handle: string, when = NEW) => {
    await store().set(K.xHandle(a), { handle, verified: true, at: when, verifiedAt: when });
    await store().set(K.xOwner(handle), a);
  };
  /** a Telegram link stamped at `when` (the store stamps the real clock) */
  const linkTg = async (a: string, handle: string, when = NEW) => {
    assert.equal((await declareHandle(getAddress(a), handle)).ok, true);
    for (const key of await kv().keys("tg:decl:")) {
      const v = await kv().get<{ handle?: string; at?: number }>(key);
      if (v && typeof v === "object" && v.handle === handle && typeof v.at === "number") await kv().set(key, { ...v, at: when });
    }
  };

  test("link, switch, hide and unlink each change what everyone sees", async () => {
    freshStores();
    const a = wallet(0xa1);
    await linkTg(a, "teller");
    await syncPublicName(a);
    assert.deepEqual(await publicNames([a]), ["teller"]);
    await linkX(a, "poster");
    assert.equal((await setPublicName(a, "x")).ok, true);
    assert.deepEqual(await publicNameInfo([a]), [{ name: "poster", verified: true, via: "x" }]);
    assert.equal((await setPublicName(a, "wallet")).ok, true);
    assert.deepEqual(await publicNames([a]), [null]);
    assert.equal((await setPublicName(a, "telegram")).ok, true);
    assert.deepEqual(await publicNames([a]), ["teller"]);
    // the shown Telegram goes away: the X name, linked knowing it would show, takes over
    await removeTelegram(getAddress(a));
    await syncPublicName(a);
    assert.deepEqual(await publicNames([a]), ["poster"]);
  });

  test("an admin removing a Telegram takes it down at once", async () => {
    freshStores();
    const a = wallet(0xa2);
    await linkTg(a, "faker");
    await syncPublicName(a);
    await removeHandle(a, "admin", "not theirs");
    assert.deepEqual(await publicNames([a]), [null]);
  });

  test("an X name shows only for the wallet that holds it", async () => {
    freshStores();
    const a = wallet(0xa3), b = wallet(0xa4);
    await linkX(a, "poster");
    await store().set(K.xOwner("poster"), b); // moved to another wallet meanwhile
    await syncPublicName(a);
    assert.deepEqual(await publicNames([a]), [null]);
  });

  test("a name you don't have can't be picked", async () => {
    freshStores();
    const a = wallet(0xa5);
    assert.deepEqual(await setPublicName(a, "telegram"), { ok: false, reason: "no_link" });
    assert.deepEqual(await setPublicName(a, "x"), { ok: false, reason: "no_x" });
  });

  test("when the choice can't be read, a hidden name stays hidden", async () => {
    freshStores();
    const a = wallet(0xa6);
    await linkTg(a, "quiet");
    await setPublicName(a, "wallet");
    const s = store();
    const mget = s.mget;
    s.mget = async () => {
      throw new Error("simulated redis timeout");
    };
    const st = await telegramStanding(a);
    assert.equal(st.unread, true);
    assert.equal(st.publicName, null);
    await syncPublicName(a, st);
    await assert.rejects(setPublicName(a, "telegram"));
    s.mget = mget;
    assert.deepEqual(await publicNames([a]), [null]);
  });

  test("an admin undo puts the link back as it was: a name never shown is asked about, not published", async () => {
    for (const forget of [false, true]) {
      freshStores();
      const a = wallet(0xa7);
      await linkTg(a, "early", OLD);
      await syncPublicName(a);
      assert.deepEqual(await publicNames([a]), [null]);
      await removeHandle(a, "admin", "checking");
      // removals recorded before the date was kept
      if (forget) await store().set(K.tgRemoved(a), { ...(await store().get<object>(K.tgRemoved(a))), linkedAt: undefined });
      assert.equal(await undoRemoveHandle(a, "admin"), "restored");
      assert.deepEqual(await publicNames([a]), [null]);
      const st = await telegramStanding(a);
      assert.equal(st.link?.handle, "early");
      assert.equal(st.askName, true);
    }
    // one that showed, shows again
    freshStores();
    const b = wallet(0xa8);
    await linkTg(b, "later");
    await syncPublicName(b);
    await removeHandle(b, "admin", "checking");
    assert.equal(await undoRemoveHandle(b, "admin"), "restored");
    assert.deepEqual(await publicNames([b]), ["later"]);
  });

  test("an answer read before the wallet hid its name can't put the name back", async () => {
    freshStores();
    const a = wallet(0xa9);
    await linkTg(a, "teller");
    const before = await telegramStanding(a);
    assert.equal(before.publicName?.name, "teller");
    await setPublicName(a, "wallet");
    await syncPublicName(a, before);
    assert.deepEqual(await publicNames([a]), [null]);
  });

  test("a choice made while a name is being put up still wins", async () => {
    freshStores();
    const a = wallet(0xaa);
    await linkTg(a, "teller");
    const s = store();
    const put = s.hsetStr;
    let raced = false;
    s.hsetStr = async (...args: Parameters<typeof put>) => {
      if (!raced && args[0] === K.tgNames()) {
        raced = true; // the wallet hides its name just as the older request writes it
        await s.set(K.tgShow(a), { show: false, at: Date.now() });
      }
      return put.apply(s, args);
    };
    await syncPublicName(a);
    s.hsetStr = put;
    assert.equal(raced, true);
    assert.deepEqual(await publicNames([a]), [null]);
  });

  test("a Telegram name another wallet holds now never goes up", async () => {
    freshStores();
    const a = wallet(0xab), b = wallet(0xac);
    await linkTg(a, "teller");
    await kv().set("tg:handle:teller", getAddress(b));
    await syncPublicName(a);
    assert.deepEqual(await publicNames([a]), [null]);
  });

  test("a Telegram that can't be read is not a Telegram that is gone", async () => {
    freshStores();
    const a = wallet(0xad);
    await linkTg(a, "teller");
    await syncPublicName(a);
    const s = kv();
    const get = s.get;
    s.get = async () => {
      throw new Error("simulated redis timeout");
    };
    const st = await telegramStanding(a);
    await syncPublicName(a, st);
    await syncPublicName(a);
    s.get = get;
    assert.equal(st.unread, true);
    assert.deepEqual(await publicNames([a]), ["teller"], "what stands, stands");
  });
});

test("the daily copy keeps wallet addresses, never names", () => {
  const row = { address: "0x1", points: 5, rank: 1 };
  const named = { ...row, name: "teller", nameVerified: true, nameVia: "x" };
  assert.deepEqual(
    withoutNames({ games: { season: 1, board: "games", rows: [named] }, week: { prizes: [3, 2], rows: [named], lastWeek: { week: "w", winners: [named] } }, season: null }),
    { games: { season: 1, board: "games", rows: [row] }, week: { prizes: [3, 2], rows: [row], lastWeek: { week: "w", winners: [row] } }, season: null },
  );
});
