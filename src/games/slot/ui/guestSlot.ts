/**
 * The machine for a guest (games/shared/guest.ts): a local stand-in for /api/games/slot/state and
 * /spin. The same engine and fairness code as the server, so a guest's spin lands, pays and checks
 * exactly like a real one, but on a seed made in this browser, for pretend points, with nothing
 * sent anywhere. One spin: it's written to storage with its result before the reels start, so a
 * reload mid-spin can't buy another (the page shows that spin's result and locks).
 */
import { isValidBet } from "../config";
import { resolveFromBytes } from "../engine";
import { CLIENT_SEED_RE, outcomeBytes, randomHex, sha256Hex } from "../fair";
import type { SlotError, SlotState, SpinResponse } from "../types";
import { guestShown, playGuestRound, stakeRefusal, type GuestStore } from "../../shared/guest";

export type GuestResult<T> = { ok: true; data: T } | { ok: false; status: number; err: SlotError };

export function guestSlot(store: GuestStore, now: () => number = Date.now) {
  let commit: { seed: string; hash: string } | null = null;
  const fresh = async () => {
    const seed = randomHex(32);
    commit = { seed, hash: await sha256Hex(seed) };
    return commit;
  };
  const refuse = (error: string, code: SlotError["code"] = "bad-request", status = 403): GuestResult<never> => ({
    ok: false,
    status,
    err: { code, error, serverSeedHash: commit?.hash ?? null },
  });

  return {
    /** what /state would say: the pretend balance and the commitment for the guest's spin */
    async state(): Promise<GuestResult<SlotState>> {
      const c = commit ?? (await fresh());
      return { ok: true, data: { address: "guest", balance: guestShown(store.get()), serverSeedHash: c.hash, recent: [] } };
    },

    /** the one spin: refused unless the try is unused, recorded with its result in one write */
    async spin(bet: number, clientSeed: string, serverSeedHash: string): Promise<GuestResult<SpinResponse>> {
      if (!isValidBet(bet) || !CLIENT_SEED_RE.test(clientSeed)) return refuse("that spin isn't valid.");
      const c = commit;
      if (!c || serverSeedHash.toLowerCase() !== c.hash) return refuse("the machine moved on. spin again.", "stale-commit", 409);
      const spinId = `slot-guest-${c.hash.slice(0, 24)}`;
      // checked before the outcome is worked out, and again (on fresh storage) as it's written
      const why = stakeRefusal(store.get(), "slot", spinId, bet);
      if (why) return refuse(why);
      const o = resolveFromBytes(await outcomeBytes(c.seed, clientSeed), bet);
      const r = store.update((s) => playGuestRound(s, { game: "slot", id: spinId, amount: bet, at: now(), returned: o.totalWin }));
      if (!r.ok) return refuse(r.error);
      commit = null;
      const next = await fresh();
      return {
        ok: true,
        data: {
          spinId,
          bet,
          stops: o.stops,
          grid: o.grid,
          lineWins: o.lineWins,
          scatterCount: o.scatterCount,
          scatterWin: o.scatterWin,
          totalWin: o.totalWin,
          serverSeed: c.seed,
          serverSeedHash: c.hash,
          clientSeed,
          nextServerSeedHash: next.hash,
          // the stake left plus what it won, for the readout; the win is never stored
          balance: guestShown(r.session),
        },
      };
    },
  };
}

export type GuestSlotApi = ReturnType<typeof guestSlot>;
