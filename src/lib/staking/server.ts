import "server-only";
import { live } from "@/games/arena/live/server";
import type { LiveGame } from "@/games/arena/live/schedule";
import { credit } from "@/lib/points/ledger";
import { cached } from "@/lib/points/memo";
import { kv } from "@/lib/server/store";
import { stakeChain } from "./chain";
import { stakingLive } from "./config";
import { STABLE_GAMES } from "./rules";
import { stable, type Stable } from "./stable";

/** the staked animals with the site's own database, chain and points */
export const theStable = () =>
  stable({
    kv,
    chain: stakeChain,
    arena: live,
    credit: (wallet, amount, reason, ref, meta) => credit(wallet, amount, reason, ref, { keepRef: true, meta }),
    now: Date.now,
  });

/** what everyone may see of a game's staked rounds; a visit also counts and pays the rounds that are over */
export const stableView = (game: LiveGame): Promise<Stable & { late: boolean }> => cached(`stake:view:${game}`, 5_000, () => theStable().view(game));

/** daily: the rounds nobody has looked in on. False for a game that couldn't be brought up to date */
export async function settleStables(): Promise<Record<string, boolean>> {
  const done: Record<string, boolean> = {};
  if (!stakingLive()) return done;
  for (const game of STABLE_GAMES)
    done[game] = await theStable()
      .view(game)
      .then(
        (v) => !v.late,
        (e) => (console.error("[staking] settle", game, e), false),
      );
  return done;
}
