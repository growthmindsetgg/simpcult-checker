/**
 * 21 for a guest (games/shared/guest.ts): a local stand-in for /api/games/blackjack/state, /deal
 * and /action. The table runs the server's own engine on a seed made in this browser, for pretend
 * points; nothing is sent anywhere. One hand, doubles and splits included: the deal records the
 * round, every move is written back (seeds and moves, so a reload replays the hand where it was,
 * like the server's "back mid-hand"), and the last move records the result.
 */
import { isValidBet } from "../config";
import { act, actionCost, legal, replay, returned, type Action, type Round } from "../engine";
import { CLIENT_SEED_RE, randomHex, sha256Hex, withShoe } from "../fair";
import type { BlackjackError, BlackjackState, HandResponse } from "../types";
import { redact } from "../view";
import {
  finishGuestRound,
  guestPhase,
  guestShown,
  placeGuestStake,
  playGuestRound,
  settleGuestRound,
  stakeRefusal,
  updateGuestHand,
  type GuestHand,
  type GuestStep,
  type GuestStore,
} from "../../shared/guest";

export type GuestResult<T> = { ok: true; data: T } | { ok: false; status: number; err: BlackjackError };

/** the guest's table deals one hand, so one hand number */
const GUEST_NONCE = 1;

export function guestBlackjack(store: GuestStore, now: () => number = Date.now) {
  let commit: { seed: string; hash: string; nonce: number } | null = null;
  const fresh = async () => {
    const seed = randomHex(32);
    commit = { seed, hash: await sha256Hex(seed), nonce: GUEST_NONCE };
    return commit;
  };
  const refuse = (error: string, code: BlackjackError["code"] = "bad-request", status = 403, hand?: HandResponse | null): GuestResult<never> => ({
    ok: false,
    status,
    err: { code, error, serverSeedHash: commit?.hash ?? null, nonce: commit?.nonce ?? null, ...(hand !== undefined ? { hand } : {}) },
  });
  /** the guest's hand under way at this table, as stored */
  const live = () => {
    const s = store.get();
    const r = s?.round;
    return guestPhase(s) === "playing" && r?.game === "blackjack" && r.hand ? { id: r.id, hand: r.hand, balance: s!.balance } : null;
  };
  const play = (h: GuestHand, extra?: Action) =>
    withShoe(h.serverSeed, h.clientSeed, h.nonce, (shoe) => {
      const r = replay(shoe, h.bet, h.actions);
      return extra ? act(shoe, r, extra) : r;
    });
  const respond = (id: string, h: GuestHand, r: Round, balance: number): HandResponse => ({
    handId: id,
    bet: h.bet,
    nonce: h.nonce,
    serverSeedHash: h.serverSeedHash,
    clientSeed: h.clientSeed,
    table: redact(r),
    balance,
    ...(r.phase === "done" ? { serverSeed: h.serverSeed, actions: [...r.actions], nextServerSeedHash: commit?.hash ?? null, nextNonce: commit?.nonce ?? null } : {}),
  });

  return {
    /** what /state would say: the pretend balance, and the hand under way if a reload interrupted one */
    async state(): Promise<GuestResult<BlackjackState>> {
      const l = live();
      if (l) {
        try {
          const r = await play(l.hand);
          return { ok: true, data: { address: "guest", balance: l.balance, serverSeedHash: null, nonce: null, hand: respond(l.id, l.hand, r, l.balance), recent: [] } };
        } catch {
          // a stored hand that won't replay (edited by hand): it ends here, unread, and the try is used
          const at = now();
          store.update((s) => {
            const x = settleGuestRound(s, { game: "blackjack", id: l.id, at, returned: null });
            return x.ok ? finishGuestRound(x.session, at) : x;
          });
        }
      }
      const c = commit ?? (await fresh());
      return { ok: true, data: { address: "guest", balance: guestShown(store.get()), serverSeedHash: c.hash, nonce: c.nonce, hand: null, recent: [] } };
    },

    /** the one hand: refused unless the try is unused; recorded with its seeds (and result, on a natural) */
    async deal(bet: number, clientSeed: string, serverSeedHash: string, nonce: number): Promise<GuestResult<HandResponse>> {
      if (!isValidBet(bet) || !CLIENT_SEED_RE.test(clientSeed)) return refuse("that hand isn't valid.");
      const l = live();
      if (l) return refuse("finish the hand on the table first.", "hand-live", 409, respond(l.id, l.hand, await play(l.hand), l.balance));
      const c = commit;
      if (!c || serverSeedHash.toLowerCase() !== c.hash || nonce !== c.nonce) return refuse("the table moved on. deal again.", "stale-commit", 409);
      const id = `bj-guest-${c.hash.slice(0, 24)}`;
      const why = stakeRefusal(store.get(), "blackjack", id, bet);
      if (why) return refuse(why);
      const h: GuestHand = { serverSeed: c.seed, serverSeedHash: c.hash, clientSeed, nonce: c.nonce, bet, actions: [] };
      const round = await play(h);
      const at = now();
      const r =
        round.phase === "done"
          ? store.update((s) => playGuestRound(s, { game: "blackjack", id, amount: bet, at, hand: h, returned: returned(round) }))
          : store.update((s) => placeGuestStake(s, { game: "blackjack", id, amount: bet, at, hand: h }));
      if (!r.ok) return refuse(r.error);
      commit = null;
      if (round.phase === "done") await fresh();
      return { ok: true, data: respond(id, h, round, guestShown(r.session)) };
    },

    /** a move on the guest's hand; a double or split takes its stake (never past the pretend points left) */
    async action(handId: string, seq: number, action: Action): Promise<GuestResult<HandResponse>> {
      const l = live();
      if (!l || l.id !== handId) return refuse("there's no hand on the table.", "no-hand", 409, null);
      const current = await play(l.hand);
      const shown = respond(l.id, l.hand, current, l.balance);
      if (current.actions.length !== seq) return refuse("the table has moved on.", "stale-seq", 409, shown);
      if (!legal(current)[action]) return refuse(`you can't ${action} now.`, "illegal", 409, shown);
      const cost = actionCost(current, action);
      const next = await play(l.hand, action);
      const at = now();
      const r = store.update((s): GuestStep => {
        // the hand as stored must still be the one this move was worked out on
        if (guestPhase(s) !== "playing" || s?.round?.id !== handId || s.round.hand?.actions.length !== seq) return { ok: false, error: "the table has moved on." };
        let x: GuestStep = cost > 0 ? placeGuestStake(s, { game: "blackjack", id: handId, amount: cost, at }) : { ok: true, session: s };
        if (!x.ok) return x;
        x = updateGuestHand(x.session, handId, next.actions);
        if (!x.ok) return x;
        return next.phase === "done" ? settleGuestRound(x.session, { game: "blackjack", id: handId, at, returned: returned(next) }) : x;
      });
      if (!r.ok) return refuse(r.error, cost > l.balance ? "insufficient" : "bad-request", 409, shown);
      if (next.phase === "done") {
        commit = null;
        await fresh();
      }
      return { ok: true, data: respond(handId, { ...l.hand, actions: next.actions }, next, guestShown(r.session)) };
    },
  };
}

export type GuestBlackjackApi = ReturnType<typeof guestBlackjack>;
