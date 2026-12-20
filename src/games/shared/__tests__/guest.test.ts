import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  GUEST_TRIAL,
  cancelGuestStake,
  cleanGuestName,
  createGuestStore,
  expireGuestRound,
  finishGuestRound,
  guestCanPlay,
  guestChipRefusal,
  guestNameError,
  guestPhase,
  guestResultLine,
  parseGuest,
  placeGuestStake,
  playGuestRound,
  serializeGuest,
  settleGuestRound,
  stakeRefusal,
  startGuest,
  type GuestSession,
  type GuestStep,
  type GuestTrialConfig,
  type StorageLike,
} from "../guest";

/** an in-memory localStorage */
function memStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
  };
}

const KEY = GUEST_TRIAL.storageKey;
const T0 = 1_750_000_000_000;

/** a step's session (fails the test if the step was refused) */
const sess = (r: GuestStep): GuestSession => {
  if (!r.ok) assert.fail(`refused: ${r.error}`);
  return r.session;
};
const refused = (r: GuestStep, re: RegExp) => {
  assert.equal(r.ok, false, "expected a refusal");
  if (!r.ok) assert.match(r.error, re);
};
const fresh = (name = "Simp Lord") => sess(startGuest(null, name, T0));
const live = (amount: number, pick = 0, id = "700") => ({ game: "chog-fight" as const, id, amount, pick, at: T0 + 1, hash: "ab".repeat(32), expiresAt: T0 + 60_000 });

describe("guest trial: the name", () => {
  it("is required", () => {
    for (const raw of ["", "   ", "\t\n"]) {
      assert.equal(guestNameError(raw), "Enter a guest name to start.");
      refused(startGuest(null, raw, T0), /enter a guest name/i);
    }
  });

  it("is trimmed and its inner whitespace collapsed", () => {
    assert.equal(cleanGuestName("  Simp   Lord \t"), "Simp Lord");
    assert.equal(fresh("  Simp   Lord  ").name, "Simp Lord");
  });

  it("is length-checked (by characters, not UTF-16 units)", () => {
    assert.match(guestNameError("a") ?? "", /at least 2/);
    assert.equal(guestNameError("ab"), null);
    assert.equal(guestNameError("x".repeat(GUEST_TRIAL.name.max)), null);
    assert.match(guestNameError("x".repeat(GUEST_TRIAL.name.max + 1)) ?? "", /20 characters at most/);
    // padding doesn't count: the trimmed name is what's checked
    assert.equal(guestNameError(`   ${"x".repeat(GUEST_TRIAL.name.max)}   `), null);
    assert.equal(guestNameError("Zoë"), null);
  });

  it("is character-checked: letters, numbers, spaces and . _ - only", () => {
    for (const ok of ["Zoë_99", "simp.lord-1", "Ângelo", "李小龙", "Moncock 4 life"]) assert.equal(guestNameError(ok), null, ok);
    for (const bad of ["<script>", "a@b.c", "x/y", "simp💖", "0x12;drop", "a\u0000b", "https://x.y"]) {
      assert.match(guestNameError(bad) ?? "", /letters, numbers, spaces/, bad);
      refused(startGuest(null, bad, T0), /letters, numbers/);
    }
  });

  it("a refused name writes nothing", () => {
    const st = memStorage();
    const store = createGuestStore(() => st);
    refused(store.update((s) => startGuest(s, " ", T0)), /enter a guest name/i);
    assert.equal(st.map.has(KEY), false);
    assert.equal(store.get(), null);
  });

  it("can be changed before the first stake, not after", () => {
    const a = fresh("first");
    assert.equal(sess(startGuest(a, "second", T0 + 5)).name, "second");
    const playing = sess(placeGuestStake(a, live(100)));
    refused(startGuest(playing, "third", T0 + 6), /already under way/);
  });
});

describe("guest trial: 1,000 pretend points and the stake limits", () => {
  it("starts on 1,000, never more, whatever startPoints says", () => {
    assert.equal(fresh().balance, 1_000);
    const cfg: GuestTrialConfig = { ...GUEST_TRIAL, startPoints: 50_000 };
    assert.equal(sess(startGuest(null, "big", T0, cfg)).balance, GUEST_TRIAL.maxPoints);
  });

  it("total stake on the round is at most 1,000", () => {
    let s = fresh();
    s = sess(placeGuestStake(s, live(500, 0)));
    s = sess(placeGuestStake(s, live(250, 1)));
    s = sess(placeGuestStake(s, live(250, 0)));
    assert.equal(s.balance, 0);
    refused(placeGuestStake(s, live(10)), /no pretend points left/);
    // a config with more points than the cap still stops at the cap
    const cfg: GuestTrialConfig = { ...GUEST_TRIAL, maxPoints: 1_000, startPoints: 1_000 };
    const t = sess(placeGuestStake(sess(startGuest(null, "cap", T0, cfg)), live(1_000), cfg));
    refused(placeGuestStake({ ...t, balance: 500 }, live(10), cfg), /1,000 pretend points at most/);
  });

  it("a stake above what's left is refused, and chips above it are off", () => {
    let s = fresh();
    s = sess(placeGuestStake(s, live(900)));
    refused(placeGuestStake(s, live(250)), /more than your 100 pretend points/);
    assert.match(guestChipRefusal(s, 250) ?? "", /100 pretend points left/);
    assert.match(guestChipRefusal(s, 101) ?? "", /100 pretend points left/);
    assert.equal(guestChipRefusal(s, 100), null);
    assert.equal(guestChipRefusal(s, 10), null);
    assert.equal(stakeRefusal(s, "chog-fight", "700", 100), null);
    assert.equal(guestChipRefusal(fresh(), 1_000), null);
    assert.match(guestChipRefusal(fresh(), 2_500) ?? "", /1,000 pretend points left/);
  });

  it("bad amounts are refused", () => {
    for (const a of [0, -10, 10.5, Number.NaN, Number.POSITIVE_INFINITY]) refused(placeGuestStake(fresh(), live(a)), /isn't valid/);
  });

  it("winnings are never credited: the balance is what the stakes left", () => {
    let s = sess(placeGuestStake(fresh(), live(400, 0)));
    s = sess(settleGuestRound(s, { game: "chog-fight", id: "700", at: T0 + 2, wins: { 0: 1_870 } }));
    assert.equal(s.balance, 600);
    assert.equal(s.round?.returned, 1_870);
    assert.match(guestResultLine(s.round), /you'd have won 1,870 on 400 staked \(\+1,470\)\. pretend points, not kept\./);
    s = sess(finishGuestRound(s, T0 + 3));
    assert.equal(s.balance, 600);
  });
});

describe("guest trial: one round, then the session locks", () => {
  it("a solo spin is the round; the lock lands only after the result", () => {
    let s = fresh();
    assert.equal(guestPhase(s), "ready");
    s = sess(playGuestRound(s, { game: "slot", id: "slot-guest-1", amount: 100, at: T0 + 1, returned: 0 }));
    assert.equal(guestPhase(s), "settled");
    // the result is known but not yet shown: no second round, and not locked yet
    refused(placeGuestStake(s, { game: "slot", id: "slot-guest-2", amount: 10, at: T0 + 2 }), /guest try is used/);
    assert.equal(s.lockedAt, undefined);
    s = sess(finishGuestRound(s, T0 + 3));
    assert.equal(guestPhase(s), "locked");
    assert.equal(s.played, 1);
    assert.match(guestResultLine(s.round), /you'd have lost 100/);
  });

  it("before the result there is nothing to lock", () => {
    const s = sess(placeGuestStake(fresh(), live(100)));
    assert.equal(guestPhase(s), "playing");
    refused(finishGuestRound(s, T0 + 2), /result isn't in yet/);
    refused(finishGuestRound(fresh(), T0 + 2), /result isn't in yet/);
  });

  it("a locked session can't place, cancel, settle or start again, in any game", () => {
    let s = sess(placeGuestStake(fresh(), live(100)));
    s = sess(settleGuestRound(s, { game: "chog-fight", id: "700", at: T0 + 2, wins: {} }));
    s = sess(finishGuestRound(s, T0 + 3));
    for (const game of ["chog-fight", "molandak-race", "moncock-fight", "slot", "roulette", "blackjack"] as const) {
      assert.equal(guestCanPlay(s, game), false, game);
      assert.match(stakeRefusal(s, game, "701", 10) ?? "", /guest try is used/);
      refused(placeGuestStake(s, { game, id: "701", amount: 10, at: T0 + 4 }), /guest try is used/);
    }
    refused(cancelGuestStake(s, { game: "chog-fight", id: "700", n: 0 }), /nothing to cancel/);
    refused(settleGuestRound(s, { game: "chog-fight", id: "700", at: T0 + 5, returned: 0 }), /no round/);
    refused(startGuest(s, "again", T0 + 6), /guest try is used/);
  });

  it("a round under way keeps other games and other rounds out", () => {
    const s = sess(placeGuestStake(fresh(), live(100, 0, "700")));
    assert.equal(guestCanPlay(s, "chog-fight"), true);
    assert.equal(guestCanPlay(s, "slot"), false);
    refused(placeGuestStake(s, { game: "slot", id: "x", amount: 10, at: T0 + 2 }), /under way in Chog Fight/);
    refused(placeGuestStake(s, live(100, 0, "701")), /another round of this game/);
    // top-ups on the same round are fine
    assert.equal(sess(placeGuestStake(s, live(100, 1, "700"))).round?.stakes.length, 2);
  });

  it("a config with rounds: 2 lets a second round start after the first", () => {
    const cfg: GuestTrialConfig = { ...GUEST_TRIAL, rounds: 2 };
    let s = sess(startGuest(null, "two", T0, cfg));
    s = sess(playGuestRound(s, { game: "slot", id: "a", amount: 100, at: T0 + 1, returned: 300 }, cfg));
    s = sess(finishGuestRound(s, T0 + 2, cfg));
    assert.equal(guestPhase(s), "ready");
    assert.equal(s.last?.id, "a");
    s = sess(playGuestRound(s, { game: "roulette", id: "b", amount: 100, at: T0 + 3, returned: 0 }, cfg));
    s = sess(finishGuestRound(s, T0 + 4, cfg));
    assert.equal(guestPhase(s), "locked");
    assert.equal(s.balance, 800);
  });
});

describe("guest trial: cancelling", () => {
  it("a round of cancelled stakes only doesn't use the try", () => {
    let s = fresh();
    s = sess(placeGuestStake(s, live(250, 0)));
    s = sess(placeGuestStake(s, live(100, 1)));
    s = sess(cancelGuestStake(s, { game: "chog-fight", id: "700", n: 0 }));
    assert.equal(guestPhase(s), "playing");
    assert.equal(s.balance, 900);
    s = sess(cancelGuestStake(s, { game: "chog-fight", id: "700", n: 1 }));
    assert.equal(guestPhase(s), "ready");
    assert.equal(s.balance, 1_000);
    assert.equal(s.round, undefined);
    assert.equal(s.played, 0);
    // free to play anything now
    assert.equal(guestCanPlay(s, "blackjack"), true);
    assert.equal(guestCanPlay(s, "moncock-fight"), true);
  });

  it("a stake can only be cancelled once, and not after the result", () => {
    let s = sess(placeGuestStake(sess(placeGuestStake(fresh(), live(100, 0))), live(100, 1)));
    s = sess(cancelGuestStake(s, { game: "chog-fight", id: "700", n: 0 }));
    refused(cancelGuestStake(s, { game: "chog-fight", id: "700", n: 0 }), /can't be cancelled/);
    refused(cancelGuestStake(s, { game: "chog-fight", id: "700", n: 9 }), /can't be cancelled/);
    s = sess(settleGuestRound(s, { game: "chog-fight", id: "700", at: T0 + 5, wins: { 1: 0 } }));
    refused(cancelGuestStake(s, { game: "chog-fight", id: "700", n: 1 }), /nothing to cancel/);
  });
});

describe("guest trial: a live round nobody saw the end of", () => {
  it("expires as missed, and that uses the try", () => {
    const s = sess(placeGuestStake(fresh(), live(100)));
    refused(expireGuestRound(s, T0 + 60_000), /still running/);
    const out = sess(expireGuestRound(s, T0 + 60_001));
    assert.equal(guestPhase(out), "locked");
    assert.equal(out.round?.returned, null);
    assert.match(guestResultLine(out.round), /left before the result/);
  });
});

describe("guest trial: storage", () => {
  it("missing, corrupt, old-version or malformed storage reads as no session", () => {
    const good = serializeGuest(fresh());
    assert.ok(parseGuest(good));
    const bad: (string | null | undefined)[] = [
      null,
      undefined,
      "",
      "{",
      "null",
      "[]",
      '"text"',
      "x".repeat(30_000),
      good.replace('"v":1', '"v":0'),
      good.replace('"v":1', '"v":2'),
      good.replace('"v":1,', ""),
      good.replace('"balance":1000', '"balance":1001'),
      good.replace('"balance":1000', '"balance":-1'),
      good.replace('"balance":1000', '"balance":"1000"'),
      good.replace('"name":"Simp Lord"', '"name":"<b>hi</b>"'),
      good.replace('"name":"Simp Lord"', '"name":""'),
      good.replace('"played":0', '"played":-1'),
    ];
    for (const raw of bad) assert.equal(parseGuest(raw), null, String(raw).slice(0, 60));
    // a round that is malformed, or holds more than the cap
    const withRound = sess(placeGuestStake(fresh(), live(100)));
    const r = JSON.parse(serializeGuest(withRound));
    assert.ok(parseGuest(JSON.stringify(r)));
    assert.equal(parseGuest(JSON.stringify({ ...r, round: { ...r.round, game: "poker" } })), null);
    assert.equal(parseGuest(JSON.stringify({ ...r, round: { ...r.round, stakes: [{ ...r.round.stakes[0], stake: 5_000 }] } })), null);
    assert.equal(parseGuest(JSON.stringify({ ...r, round: { ...r.round, stakes: "x" } })), null);
    assert.equal(parseGuest(JSON.stringify({ ...r, lockedAt: "soon" })), null);
  });

  it("the store treats unreadable storage as no session, and a new start replaces it", () => {
    const st = memStorage();
    st.setItem(KEY, "{not json");
    const store = createGuestStore(() => st);
    assert.equal(store.get(), null);
    sess(store.update((s) => startGuest(s, "fresh start", T0)));
    assert.equal(store.get()?.name, "fresh start");
    st.setItem(KEY, JSON.stringify({ v: 0, name: "old", balance: 5 }));
    assert.equal(store.get(), null);
  });

  it("get() returns the same object until the stored text changes (for useSyncExternalStore)", () => {
    const st = memStorage();
    const store = createGuestStore(() => st);
    sess(store.update((s) => startGuest(s, "same", T0)));
    const a = store.get();
    assert.ok(a);
    assert.equal(store.get(), a);
    sess(store.update((s) => placeGuestStake(s, live(10))));
    assert.notEqual(store.get(), a);
  });

  it("subscribers hear about writes", () => {
    const st = memStorage();
    const store = createGuestStore(() => st);
    let heard = 0;
    const off = store.subscribe(() => heard++);
    sess(store.update((s) => startGuest(s, "listener", T0)));
    assert.equal(heard, 1);
    refused(store.update((s) => placeGuestStake(s, live(5_000))), /more than your/);
    assert.equal(heard, 1, "a refused step writes and announces nothing");
    off();
    sess(store.update((s) => placeGuestStake(s, live(10))));
    assert.equal(heard, 1);
  });

  it("storage that throws or won't take a write: no trial on offer, and every step is refused", () => {
    const throwing: StorageLike = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("SecurityError");
      },
      removeItem: () => {},
    };
    const store = createGuestStore(() => throwing);
    assert.equal(store.get(), null);
    assert.equal(store.available(), false);
    refused(store.update((s) => startGuest(s, "no storage", T0)), /won't keep a guest try/);

    const none = createGuestStore(() => null);
    assert.equal(none.available(), false);
    refused(none.update((s) => startGuest(s, "no storage", T0)), /won't keep a guest try/);

    const throwsGetter = createGuestStore(() => {
      throw new Error("blocked");
    });
    assert.equal(throwsGetter.get(), null);
    assert.equal(throwsGetter.available(), false);
  });

  it("a write that fails (storage full) refuses the stake and leaves the session as it was", () => {
    const st = memStorage();
    const store = createGuestStore(() => st);
    sess(store.update((s) => startGuest(s, "full disk", T0)));
    const before = st.getItem(KEY);
    const realSet = st.setItem;
    st.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    refused(store.update((s) => placeGuestStake(s, live(100))), /won't keep a guest try/);
    st.setItem = realSet;
    assert.equal(st.getItem(KEY), before);
    assert.equal(guestPhase(store.get()), "ready");
  });

  it("a reload mid-round can't buy a second round", () => {
    const st = memStorage();
    const tab1 = createGuestStore(() => st);
    sess(tab1.update((s) => startGuest(s, "reloader", T0)));
    sess(tab1.update((s) => placeGuestStake(s, { game: "blackjack", id: "bj-1", amount: 100, at: T0 + 1 })));
    // the page reloads: a new store over the same storage
    const tab2 = createGuestStore(() => st);
    assert.equal(guestPhase(tab2.get()), "playing");
    refused(tab2.update((s) => startGuest(s, "reloader", T0 + 2)), /already under way/);
    refused(tab2.update((s) => placeGuestStake(s, { game: "blackjack", id: "bj-2", amount: 100, at: T0 + 2 })), /another round/);
    refused(tab2.update((s) => playGuestRound(s, { game: "slot", id: "s-1", amount: 10, at: T0 + 2, returned: 0 })), /under way in 21/);
    // and a solo round, written with its result in one go, stays used after a reload too
    const st2 = memStorage();
    const a = createGuestStore(() => st2);
    sess(a.update((s) => startGuest(s, "spinner", T0)));
    sess(a.update((s) => playGuestRound(s, { game: "slot", id: "s-1", amount: 10, at: T0 + 1, returned: 0 })));
    const b = createGuestStore(() => st2);
    assert.equal(guestPhase(b.get()), "settled");
    refused(b.update((s) => playGuestRound(s, { game: "slot", id: "s-2", amount: 10, at: T0 + 2, returned: 0 })), /guest try is used/);
  });

  it("the trial switched off: no session, nothing written", () => {
    const st = memStorage();
    const cfg: GuestTrialConfig = { ...GUEST_TRIAL, enabled: false };
    const store = createGuestStore(() => st, cfg);
    refused(store.update((s) => startGuest(s, "off", T0, cfg)), /off right now/i);
    assert.equal(st.map.size, 0);
    st.setItem(KEY, serializeGuest(fresh()));
    assert.equal(store.get(), null);
    assert.match(stakeRefusal(fresh(), "slot", "x", 10, cfg) ?? "", /off right now/);
  });

  it("only the one versioned key is used", () => {
    const st = memStorage();
    const store = createGuestStore(() => st);
    store.available();
    sess(store.update((s) => startGuest(s, "keys", T0)));
    sess(store.update((s) => placeGuestStake(s, live(100))));
    assert.deepEqual([...st.map.keys()], ["simp:guest:v1"]);
    const stored = JSON.parse(st.map.get("simp:guest:v1")!);
    assert.equal(stored.v, 1);
    assert.equal(stored.name, "keys");
  });
});
