import "server-only";
import { stakeChain } from "@/lib/staking/chain";
import { stakingLive, type StakeAssetId } from "@/lib/staking/config";
import { dayOf } from "./budget";
import { kv } from "./store";

/**
 * More slot spins for a staked r3tard, skrumpey or 10k Squad NFT: 40 a day on top of the free ones and
 * no hourly limit. One per wallet, however many NFTs, and one NFT counts for one wallet a day, so
 * passing it round a circle of wallets brings nothing. Does nothing, and asks nobody, while staking is off.
 */
const KEY = "stake:spins";
const dayKey = (day: string) => `${KEY}:${day}`;
const DAY_TTL = 3 * 86_400;
const FRESH_MS = 60_000;

declare global {
  var __simpSpinPerk: Map<string, { day: string; at: number; has: boolean }> | undefined;
}
const seen = () => (globalThis.__simpSpinPerk ??= new Map());

const idOf = (asset: StakeAssetId, tokenId: string) => `${asset}:${tokenId}`;

/** is this NFT staked by this wallet now, and not already counted for another wallet today? */
async function counts(wallet: string, id: string, day: string): Promise<boolean> {
  const [asset, tokenId] = id.split(":") as [StakeAssetId, string];
  const s = await stakeChain.nft(asset, tokenId);
  if (s?.staker !== wallet) return false;
  if (await kv().hsetnx(dayKey(day), id, wallet)) {
    await kv().expire(dayKey(day), DAY_TTL);
    return true;
  }
  return (await kv().hget<string>(dayKey(day), id)) === wallet;
}

export async function hasSpinPerk(wallet: string, now: number = Date.now()): Promise<boolean> {
  if (!stakingLive(now)) return false;
  const who = wallet.toLowerCase();
  const day = dayOf(now);
  const mem = seen();
  const last = mem.get(who);
  if (last && last.day === day && now - last.at < FRESH_MS) return last.has;
  let has = false;
  try {
    const id = await kv().hget<string>(KEY, who);
    has = !!id && (await counts(who, id, day));
  } catch (e) {
    // Monad or the store didn't answer: what was true a moment ago stays true today, nothing new is granted
    console.warn("[spinperk]", e instanceof Error ? e.message.slice(0, 160) : e);
    has = last?.day === day && last.has;
  }
  if (mem.size > 5000) mem.clear();
  mem.set(who, { day, at: now, has });
  return has;
}

/** the NFT a wallet's extra spins come from; false when it isn't staked by that wallet */
export async function setSpinNft(wallet: string, asset: StakeAssetId, tokenId: string): Promise<boolean> {
  const who = wallet.toLowerCase();
  if ((await stakeChain.nft(asset, tokenId))?.staker !== who) return false;
  await kv().hset(KEY, who, idOf(asset, tokenId));
  seen().delete(who);
  return true;
}
export const spinNftOf = async (wallet: string): Promise<string | null> => (await kv().hget<string>(KEY, wallet.toLowerCase())) ?? null;
