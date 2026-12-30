import { assertSameOrigin, fail, handle, HttpError, ok, readJson, requireSession } from "@/lib/points/http";
import type { LiveGame } from "@/games/arena/live/schedule";
import { rateLimit } from "@/lib/server/ratelimit";
import { getSession } from "@/lib/server/session";
import { spinsLeft } from "@/lib/server/spinbank";
import { setSpinNft, spinNftOf } from "@/lib/server/spinperk";
import { STAKE_ASSETS, STAKING_STATUS, stakingLive, type StakeAssetId } from "@/lib/staking/config";
import { STABLE_GAMES } from "@/lib/staking/rules";
import { stableView, theStable } from "@/lib/staking/server";
import { StableError, type Stable } from "@/lib/staking/stable";

export const dynamic = "force-dynamic";

const STATUS: Record<StableError["code"], number> = { busy: 503, "not-staked": 409, "too-many": 409, "wrong-game": 400 };

/** a game's staked rounds, with the signed-in wallet's own animals; what is owed to others stays inside */
const shown = (s: Stable, me: string | null) => ({
  recent: s.recent,
  day: s.day,
  playing: Object.values(s.animals).filter((a) => a.playing !== null).length,
  mine: me ? Object.values(s.animals).filter((a) => a.wallet === me) : [],
});

/** is staking open, how the staked rounds went, and what this wallet has in them */
export async function GET() {
  try {
    const open = stakingLive();
    const me = (await getSession().catch(() => null))?.address.toLowerCase() ?? null;
    // null: the count of bought spins couldn't be read just now
    const bought = me ? await spinsLeft(me).catch(() => null) : 0;
    if (!open) return ok({ live: false, status: STAKING_STATUS, bought, spinNft: null, games: {} });
    const [spinNft, ...views] = await Promise.all([me ? spinNftOf(me).catch(() => null) : null, ...STABLE_GAMES.map((g) => stableView(g).catch(() => null))]);
    return ok({ live: true, status: "", bought, spinNft, games: Object.fromEntries(STABLE_GAMES.map((g, i) => [g, views[i] && shown(views[i], me)])) });
  } catch (e) {
    return fail(e);
  }
}

/**
 * { action: "play" | "rest", asset, ref }: send a staked animal in, or let it rest.
 * { action: "spins", asset, ref }: this staked NFT gives its owner the extra spins.
 * Nothing here moves an NFT or a token: the contract is asked who staked it, every time.
 */
export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  const s = await requireSession();
  if (!stakingLive()) throw new HttpError(409, `staking is ${STAKING_STATUS}`, "not_live");
  const who = s.address.toLowerCase();
  const body = await readJson<{ action?: unknown; asset?: unknown; ref?: unknown }>(req);
  if (!(await rateLimit("staking", who, 60, 3600))) throw new HttpError(429, "that was a lot of changes, try again in an hour", "too_many");
  const { action, asset, ref } = body;
  if (typeof asset !== "string" || !Object.hasOwn(STAKE_ASSETS, asset)) throw new HttpError(400, "unknown NFT or token", "bad_asset");
  if (typeof ref !== "string" || !/^(0|[1-9]\d{0,77})$/.test(ref)) throw new HttpError(400, "that isn't a token number", "bad_ref");
  const it = STAKE_ASSETS[asset as StakeAssetId];
  if (action === "spins") {
    if (it.role !== "spins") throw new HttpError(400, `${it.name} doesn't give extra spins`, "bad_asset");
    const mine = await setSpinNft(who, it.id, ref).catch((e) => {
      console.error("[staking] stakeOf", e);
      throw new HttpError(503, "couldn't read Monad just now, try again in a moment", "chain");
    });
    if (!mine) throw new HttpError(409, "the staking contract doesn't have that one from your wallet", "not_staked");
    return ok({ ok: true });
  }
  if (action !== "play" && action !== "rest") throw new HttpError(400, "unknown action", "bad_action");
  if (it.role !== "fighter" || !it.game) throw new HttpError(400, `${it.name} doesn't play in a game`, "bad_asset");
  try {
    const after = await theStable().set(it.game as LiveGame, who, it.id, ref, action === "play");
    return ok({ ok: true, ...shown(after, who) });
  } catch (e) {
    if (e instanceof StableError) throw new HttpError(STATUS[e.code], e.message, e.code);
    console.error("[staking] set", e);
    throw new HttpError(503, "couldn't read Monad just now, try again in a moment", "chain");
  }
});
