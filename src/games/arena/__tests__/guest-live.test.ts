import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { lineupFor, settle } from "../engine";
import { slotInfo, type LiveGame } from "../live/schedule";
import type { LivePublic, LiveReveal } from "../live/types";
import { guestLiveBet, guestLiveCancel, liveGuestExpiry, guestLiveMine, guestLiveMissed, guestLiveOutcome, guestLiveSettle, liveGuestId } from "../ui/guestLive";
import { createGuestStore, expireGuestRound, finishGuestRound, guestPhase, guestResultLine, startGuest, type GuestSession, type GuestStep, type StorageLike } from "../../shared/guest";

/**
 * A guest's pretend bets on the live rooms (ui/guestLive.ts): stakes as the room shows them, the
 * cancel window giving the try back, settling against the real reveal (or `previous`), missing it,
 * and none of it ever touching the network.
 */
const GAME: LiveGame = "chog-fight";
const SLOT = 9_000;
const HASH = "cd".repeat(32);
const T0 = 1_750_000_000_000;
const lineup = lineupFor(GAME, HASH);
const reveal = (winner: number) => ({ winner }) as unknown as LiveReveal;
type Pub = Pick<LivePublic, "slot" | "serverSeedHash" | "lineup" | "reveal" | "previous">;
const pubAt = (slot: number, over: Partial<Pub> = {}): Pub => ({ slot: slotInfo(GAME, slot), serverSeedHash: HASH, lineup, reveal: null, previous: null, ...over });

const sess = (r: GuestStep): GuestSession => {
  if (!r.ok) assert.fail(`refused: ${r.error}`);
  return r.session;
};
const guest = () => sess(startGuest(null, "Ringside Simp", T0));

describe("guest live: pretend stakes on the real rounds", () => {
  it("a stake becomes the room's own bet record, newest first", () => {
    let s = guest();
    s = sess(guestLiveBet(s, pubAt(SLOT), 0, 250, T0 + 1));
    s = sess(guestLiveBet(s, pubAt(SLOT), 1, 100, T0 + 2));
    const mine = guestLiveMine(s, GAME, T0 + 3);
    assert.equal(mine.balance, 650);
    assert.deepEqual(
      mine.bets.map((b) => [b.slot, b.game, b.hash, b.n, b.pick, b.stake, b.status]),
      [
        [SLOT, GAME, HASH, 1, 1, 100, "placed"],
        [SLOT, GAME, HASH, 0, 0, 250, "placed"],
      ],
    );
    assert.equal(s.round?.id, liveGuestId(SLOT));
    assert.equal(s.round?.expiresAt, liveGuestExpiry(GAME, SLOT));
    // another game's room shows none of it
    assert.deepEqual(guestLiveMine(s, "moncock-fight", T0).bets, []);
  });

  it("three picks and top-ups, never past 1,000 in all", () => {
    let s = guest();
    s = sess(guestLiveBet(s, pubAt(SLOT), 0, 500, T0 + 1));
    s = sess(guestLiveBet(s, pubAt(SLOT), 1, 250, T0 + 2));
    s = sess(guestLiveBet(s, pubAt(SLOT), 0, 250, T0 + 3));
    const over = guestLiveBet(s, pubAt(SLOT), 1, 10, T0 + 4);
    assert.equal(over.ok, false);
    // the next round is another round: not while this one is the try
    const next = guestLiveBet(sess(guestLiveCancel(s, { game: GAME, slot: SLOT, n: 2 })), pubAt(SLOT + 1), 0, 10, T0 + 5);
    assert.equal(next.ok, false);
  });

  it("cancelling every stake gives the try back", () => {
    let s = sess(guestLiveBet(guest(), pubAt(SLOT), 0, 100, T0 + 1));
    s = sess(guestLiveCancel(s, { game: GAME, slot: SLOT, n: 0 }));
    assert.equal(guestPhase(s), "ready");
    assert.equal(s.balance, 1_000);
    assert.equal(guestLiveMine(s, GAME, T0).bets.length, 0);
    assert.equal(guestLiveCancel(s, { game: GAME, slot: SLOT, n: undefined }).ok, false);
  });

  it("settles each stake as the server would, credits nothing, and the next try opens only when finished", () => {
    let s = guest();
    s = sess(guestLiveBet(s, pubAt(SLOT), 0, 400, T0 + 1));
    s = sess(guestLiveBet(s, pubAt(SLOT), 1, 100, T0 + 2));
    const winner = 0;
    s = sess(guestLiveSettle(s, GAME, SLOT, lineup, winner, T0 + 10));
    const pays = settle(lineup, 0, 400, winner).win;
    assert.ok(pays > 400);
    assert.equal(s.round?.returned, pays);
    assert.equal(s.balance, 500, "winnings shown, never added");
    const mine = guestLiveMine(s, GAME, T0 + 11);
    assert.deepEqual(
      mine.bets.map((b) => [b.pick, b.status, b.win]),
      [
        [1, "settled", 0],
        [0, "settled", pays],
      ],
    );
    assert.equal(guestPhase(s), "settled");
    assert.match(guestResultLine(s.round), /you'd have won .* on 500 staked .*Pretend points, not kept/);
    assert.equal(guestLiveBet(s, pubAt(SLOT + 3), 0, 10, T0 + 11).ok, false, "not while the result is up");
    s = sess(finishGuestRound(s, T0 + 12));
    assert.equal(guestPhase(s), "ready");
    assert.equal(s.balance, 1_000);
    // the third try's end locks the room
    s = sess(finishGuestRound(sess(guestLiveSettle(sess(guestLiveBet({ ...s, played: 2 }, pubAt(SLOT + 3), 0, 10, T0 + 13)), GAME, SLOT + 3, lineup, 0, T0 + 14)), T0 + 15));
    assert.equal(guestPhase(s), "locked");
    assert.equal(guestLiveBet(s, pubAt(SLOT + 4), 0, 10, T0 + 16).ok, false);
  });

  it("the expiry is kept in the browser's clock: a browser 8 minutes fast doesn't end the try before the round runs", () => {
    const fast = 8 * 60_000; // browser ahead of the server: offset = server - browser = -8 min
    const s = sess(guestLiveBet(guest(), pubAt(SLOT), 0, 100, T0 + 1, -fast));
    assert.equal(s.round?.expiresAt, liveGuestExpiry(GAME, SLOT) + fast);
    const lockInBrowser = slotInfo(GAME, SLOT).lockAt + fast;
    assert.equal(expireGuestRound(s, lockInBrowser + 60_000).ok, false, "still running in the browser's clock");
    assert.equal(expireGuestRound(s, liveGuestExpiry(GAME, SLOT) + fast + 1).ok, true, "and ends after the real expiry");
  });

  it("a wrong slot or game can't settle the round", () => {
    const s = sess(guestLiveBet(guest(), pubAt(SLOT), 0, 100, T0 + 1));
    assert.equal(guestLiveSettle(s, GAME, SLOT + 1, lineup, 0, T0).ok, false);
    assert.equal(guestLiveSettle(s, "moncock-fight", SLOT, lineup, 0, T0).ok, false);
    assert.equal(guestLiveMissed(s, "moncock-fight", T0).ok, false);
  });
});

describe("guest live: where the result comes from", () => {
  const s = sess(guestLiveBet(guest(), pubAt(SLOT), 0, 100, T0 + 1));

  it("the round on now: only once its show is over", () => {
    assert.equal(guestLiveOutcome(s, GAME, pubAt(SLOT), false), null, "still betting");
    assert.equal(guestLiveOutcome(s, GAME, pubAt(SLOT, { reveal: reveal(1) }), false), null, "the show is on: no spoiler");
    assert.deepEqual(guestLiveOutcome(s, GAME, pubAt(SLOT, { reveal: reveal(1) }), true), { slot: SLOT, lineup, winner: 1, here: true });
  });

  it("the round before, from `previous`", () => {
    const pub = pubAt(SLOT + 1, { previous: { slot: slotInfo(GAME, SLOT), lineup, winner: 0, payouts: [] } });
    assert.deepEqual(guestLiveOutcome(s, GAME, pub, false), { slot: SLOT, lineup, winner: 0, here: false });
  });

  it("missed once the room has moved past both", () => {
    assert.equal(guestLiveOutcome(s, GAME, pubAt(SLOT + 2), false), "missed");
    const pub = pubAt(SLOT + 2, { previous: { slot: slotInfo(GAME, SLOT + 1), lineup, winner: 0, payouts: [] } });
    assert.equal(guestLiveOutcome(s, GAME, pub, false), "missed");
    const out = sess(guestLiveMissed(s, GAME, T0 + 99));
    assert.equal(out.round?.returned, null);
  });

  it("nothing for another game's room, or with no round under way", () => {
    assert.equal(guestLiveOutcome(s, "moncock-fight", pubAt(SLOT, { reveal: reveal(0) }), true), null);
    assert.equal(guestLiveOutcome(guest(), GAME, pubAt(SLOT, { reveal: reveal(0) }), true), null);
  });

  it("a round left open past its expiry ends as missed and uses one try", () => {
    const at = liveGuestExpiry(GAME, SLOT) + 1;
    assert.ok(at > slotInfo(GAME, SLOT + 1).closeAt);
    const out = sess(expireGuestRound(s, at));
    assert.equal(guestPhase(out), "ready");
    assert.equal(out.played, 1);
  });
});

describe("guest data never reaches the network", () => {
  const calls: unknown[][] = [];
  let realFetch: typeof fetch;
  beforeEach(() => {
    calls.length = 0;
    realFetch = globalThis.fetch;
    globalThis.fetch = (async (...a: unknown[]) => {
      calls.push(a);
      throw new Error("no network in guest mode");
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("a whole live try (start, stakes, cancel, settle, finish) makes no request", () => {
    const map = new Map<string, string>();
    const st: StorageLike = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v), removeItem: (k) => void map.delete(k) };
    const store = createGuestStore(() => st);
    assert.equal(store.available(), true);
    sess(store.update((x) => startGuest(x, "Quiet Simp", T0)));
    sess(store.update((x) => guestLiveBet(x, pubAt(SLOT), 0, 100, T0 + 1)));
    sess(store.update((x) => guestLiveBet(x, pubAt(SLOT), 1, 100, T0 + 2)));
    sess(store.update((x) => guestLiveCancel(x, { game: GAME, slot: SLOT, n: 1 })));
    guestLiveMine(store.get(), GAME, T0 + 3);
    guestLiveOutcome(store.get(), GAME, pubAt(SLOT, { reveal: reveal(0) }), true);
    sess(store.update((x) => guestLiveSettle(x, GAME, SLOT, lineup, 0, T0 + 4)));
    sess(store.update((x) => finishGuestRound(x, T0 + 5)));
    assert.equal(guestPhase(store.get()), "ready");
    assert.deepEqual(calls, []);
  });

  it("the guest modules have no network code, and the room's guest branches return before any request", () => {
    const src = (p: string) => readFileSync(join(process.cwd(), "src", p), "utf8");
    for (const p of [
      "games/shared/guest.ts",
      "games/shared/useGuest.ts",
      "games/shared/GuestTrial.tsx",
      "games/arena/ui/guestLive.ts",
      "games/slot/ui/guestSlot.ts",
      "games/roulette/ui/guestRoulette.ts",
      "games/blackjack/ui/guestBlackjack.ts",
    ]) {
      // the code, not its comments (the transports' doc comments name the routes they stand in for)
      const code = src(p)
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const bad of ["fetch(", "XMLHttpRequest", "sendBeacon", "WebSocket", "EventSource", "/api/"]) assert.ok(!code.includes(bad), `${p} mentions ${bad}`);
    }
    // useLiveArena: in bet, cancel and loadMine the guest branch comes before the request it replaces
    const hook = src("games/arena/ui/useLiveArena.ts");
    const within = (start: string, guard: string, request: string) => {
      const from = hook.indexOf(start);
      assert.ok(from >= 0, start);
      const g = hook.indexOf(guard, from);
      const r = hook.indexOf(request, from);
      assert.ok(g > from && r > from && g < r, `${start}: "${guard}" must come before "${request}"`);
    };
    within("const bet = useCallback(", "if (guestNow())", '"/api/games/arena/live/bet"');
    within("const cancel = useCallback(", "if (guestNow())", '"/api/games/arena/live/cancel"');
    within("const loadMine = useCallback(", "guestStore.get() !== null", '"/api/games/arena/live/me"');
    // and the guest's name is never part of a request
    assert.ok(!/guestName[^\n]*(get<|fetch\(|body)/.test(hook));
  });
});
