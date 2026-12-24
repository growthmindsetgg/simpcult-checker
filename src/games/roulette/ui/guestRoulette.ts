/**
 * Roulette for a guest (games/shared/guest.ts): a local stand-in for /api/games/roulette/state and
 * /spin, with the server's own layout rules, wheel and payouts, on a seed made in this browser, for
 * pretend points; nothing is sent anywhere. One spin, written to storage with its result before the
 * ball flies, so a reload mid-spin shows that result and locks instead of buying another.
 */
import { canonicalLayout, isLayoutError, type Bet } from "../bets";
import { settle } from "../engine";
import { CLIENT_SEED_RE, pocketFor, randomHex, sha256Hex } from "../fair";
import type { RouletteError, RouletteSpinResponse, RouletteState } from "../types";
import { guestShown, playGuestRound, stakeRefusal, type GuestStore } from "../../shared/guest";

export type GuestResult<T> = { ok: true; data: T } | { ok: false; status: number; err: RouletteError };

/** the guest's wheel: one spin, so one hand number */
const GUEST_NONCE = 1;

export function guestRoulette(store: GuestStore, now: () => number = Date.now) {
  let commit: { seed: string; hash: string; nonce: number } | null = null;
  const fresh = async () => {
    const seed = randomHex(32);
    commit = { seed, hash: await sha256Hex(seed), nonce: GUEST_NONCE };
    return commit;
  };
  const refuse = (error: string, code: RouletteError["code"] = "bad-request", status = 403): GuestResult<never> => ({
    ok: false,
    status,
    err: { code, error, serverSeedHash: commit?.hash ?? null, nonce: commit?.nonce ?? null },
  });

  return {
    async state(): Promise<GuestResult<RouletteState>> {
      const c = commit ?? (await fresh());
      return { ok: true, data: { address: "guest", balance: guestShown(store.get()), serverSeedHash: c.hash, nonce: c.nonce, recent: [] } };
    },

    async spin(bets: Bet[], clientSeed: string, serverSeedHash: string): Promise<GuestResult<RouletteSpinResponse>> {
      const layout = canonicalLayout(bets);
      if (isLayoutError(layout)) return refuse(layout.error);
      if (!CLIENT_SEED_RE.test(clientSeed)) return refuse("that spin isn't valid.");
      const c = commit;
      if (!c || serverSeedHash.toLowerCase() !== c.hash) return refuse("the table moved on. spin again.", "stale-commit", 409);
      const spinId = `roulette-guest-${c.hash.slice(0, 24)}`;
      const why = stakeRefusal(store.get(), "roulette", spinId, layout.total);
      if (why) return refuse(why);
      const st = settle(layout.bets, await pocketFor(c.seed, clientSeed, c.nonce));
      const r = store.update((s) => playGuestRound(s, { game: "roulette", id: spinId, amount: layout.total, at: now(), returned: st.totalWin }));
      if (!r.ok) return refuse(r.error);
      commit = null;
      const next = await fresh();
      return {
        ok: true,
        data: {
          spinId,
          pocket: st.pocket,
          bets: layout.bets,
          results: st.results,
          total: st.total,
          totalWin: st.totalWin,
          nonce: c.nonce,
          serverSeed: c.seed,
          serverSeedHash: c.hash,
          clientSeed,
          nextServerSeedHash: next.hash,
          nextNonce: next.nonce,
          // the stakes left plus what they won, for the readout; the win is never stored
          balance: guestShown(r.session),
        },
      };
    },
  };
}

export type GuestRouletteApi = ReturnType<typeof guestRoulette>;
