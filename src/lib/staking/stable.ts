import "server-only";
import { randomUUID } from "node:crypto";
import type { LiveArena } from "@/games/arena/live/core";
import { slotAt, slotInfo, type LiveGame } from "@/games/arena/live/schedule";
import { dayOf } from "@/lib/server/budget";
import type { KV } from "@/lib/server/store";
import type { StakeChain, TokenStake } from "./chain";
import { isTokenAsset, STAKE_ASSETS, type StakeAssetId, type TokenAssetId } from "./config";
import { afterRun, assign, energyAt, houseStake, nextStakedSlot, rewardFor, STABLE, type AnimalId } from "./rules";

/**
 * The staked animals of one game, kept in one document. Nothing runs in the background: whoever looks
 * next (a visitor, the owner, the daily job) settles the staked rounds that have been shown since.
 *
 * A round counts for an animal that was playing when its betting opened and that the staking contract
 * says has been staked by that wallet ever since. If Monad doesn't answer, the round waits. What is won
 * is written down first and paid after, under a reference that can only be paid once.
 */
export type Animal = AnimalId & {
  /** playing since (ms), or null while it rests */
  playing: number | null;
  energy: number;
  /** when that energy was true */
  at: number;
  /** the slot it last ran in, -1 for never */
  lastRun: number;
};
export type StakedRun = {
  slot: number;
  at: number;
  house: number;
  /** the winning runner's name */
  winner: string;
  runs: { asset: StakeAssetId; ref: string; wallet: string; as: string; won: boolean }[];
  /** what the winning animal's owner got; 0 when none of the staked animals won or the day's points were used up */
  paid: number;
};
type Owed = { wallet: string; amount: number; ref: string; slot: number };
export type Stable = {
  /** the last staked round that has been counted */
  through: number;
  animals: Record<string, Animal>;
  /** per token and wallet, the contract's running total at the last look */
  held: Record<string, { held: string; at: number }>;
  day: { day: string; paid: number };
  recent: StakedRun[];
  owed: Owed[];
};

export class StableError extends Error {
  readonly code: "busy" | "not-staked" | "too-many" | "wrong-game";
  constructor(code: StableError["code"], message: string) {
    super(message);
    this.code = code;
  }
}

export type StableDeps = {
  kv: () => KV;
  chain: StakeChain;
  arena: () => Pick<LiveArena, "round">;
  credit(wallet: string, amount: number, reason: string, ref: string, meta: Record<string, unknown>): Promise<unknown>;
  now(): number;
};

export const STABLE_KEY = "stake:stable";
const lockKey = (game: LiveGame) => `stake:lock:${game}`;
const LOCK_SEC = 45;
const RECENT = 12;
/** rounds one visit catches up on at most; the rest follow with the next */
const MOST_ROUNDS = 40;

export const animalKey = (a: AnimalId) => (isTokenAsset(a.asset) ? `${a.asset}:${a.wallet}:${a.ref}` : `${a.asset}:${a.ref}`);

export function stable(d: StableDeps) {
  const read = async (game: LiveGame): Promise<Stable> =>
    (await d.kv().hget<Stable>(STABLE_KEY, game)) ?? {
      through: slotAt(game, d.now()),
      animals: {},
      held: {},
      day: { day: "", paid: 0 },
      recent: [],
      owed: [],
    };

  /** one change at a time per game; a holder that took too long finds its write refused */
  async function change<T>(game: LiveGame, fn: (s: Stable, save: () => Promise<void>) => Promise<T>): Promise<T> {
    const token = randomUUID();
    if (!(await d.kv().setnx(lockKey(game), token, LOCK_SEC))) throw new StableError("busy", "the stable is busy, try again in a few seconds");
    try {
      const s = await read(game);
      const save = async () => {
        if ((await d.kv().hwriteIf(lockKey(game), token, STABLE_KEY, game, s)) !== "ok") throw new StableError("busy", "the stable is busy, try again in a few seconds");
      };
      return await fn(s, save);
    } finally {
      await d.kv().delIf(lockKey(game), token).catch(() => {});
    }
  }

  async function pay(game: LiveGame, s: Stable, save: () => Promise<void>) {
    if (!s.owed.length) return;
    for (const o of s.owed) await d.credit(o.wallet, o.amount, "stake:win", o.ref, { game, slot: o.slot });
    s.owed = [];
    await save();
  }

  /** whole millions this wallet really had staked since the last look, on average */
  function unitsHeld(s: Stable, key: string, t: TokenStake): number {
    const last = s.held[key];
    s.held[key] = { held: t.held.toString(), at: t.at };
    if (!last || t.at <= last.at) return t.entries;
    return Math.min(t.entries, Number((t.held - BigInt(last.held)) / BigInt(Math.round((t.at - last.at) / 1000))));
  }

  /** from when on the contract says each playing animal has been staked by its wallet; absent: it isn't */
  async function stakedSince(s: Stable, who: Animal[]): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const tokens = new Map<string, Animal[]>();
    const nfts: Animal[] = [];
    for (const a of who) {
      if (!isTokenAsset(a.asset)) nfts.push(a);
      else tokens.set(`${a.asset}:${a.wallet}`, [...(tokens.get(`${a.asset}:${a.wallet}`) ?? []), a]);
    }
    // a few at a time, so a full stable doesn't run into the node's limit
    const jobs = [
      ...nfts.map((a) => async () => {
        const n = await d.chain.nft(a.asset, a.ref);
        if (n?.staker === a.wallet) out.set(animalKey(a), n.since);
      }),
      ...[...tokens].map(([key, list]) => async () => {
        const t = await d.chain.tokens(list[0].asset as TokenAssetId, list[0].wallet);
        const units = unitsHeld(s, key, t);
        for (const a of list) if (Number(a.ref) < units) out.set(animalKey(a), t.since);
      }),
    ];
    for (let i = 0; i < jobs.length; i += 8) await Promise.all(jobs.slice(i, i + 8).map((j) => j()));
    return out;
  }

  /** count every staked round that has been shown since the last look; false when some have to wait */
  async function catchUp(game: LiveGame, s: Stable): Promise<{ changed: boolean; upToDate: boolean }> {
    const now = d.now();
    const due: { slot: number; round: Awaited<ReturnType<LiveArena["round"]>> }[] = [];
    let upToDate = true;
    const playing = Object.values(s.animals).filter((a) => a.playing !== null);
    let through = s.through;
    for (let slot = nextStakedSlot(game, s.through); ; slot = nextStakedSlot(game, slot)) {
      const info = slotInfo(game, slot);
      if (info.lockAt >= now) break;
      if (!playing.some((a) => a.playing! <= info.openAt)) {
        // nobody was in it: it counts for nothing, whether or not its show is over
        if (info.closeAt > now) break;
        through = slot;
        continue;
      }
      if (due.length >= MOST_ROUNDS) {
        upToDate = false;
        break;
      }
      const round = await d.arena().round(game, slot);
      if (round.info.lockAt + round.showMs > now) {
        upToDate = false;
        break;
      }
      due.push({ slot, round });
      through = slot;
    }
    if (through === s.through) return { changed: false, upToDate };
    s.through = through;
    if (!due.length) return { changed: true, upToDate };

    const since = await stakedSince(s, playing);
    for (const { slot, round } of due) {
      const { openAt } = round.info;
      const field = playing
        .filter((a) => a.playing! <= openAt && (since.get(animalKey(a)) ?? Infinity) <= openAt)
        .map((a) => ({ id: animalKey(a), lastRun: a.lastRun, energy: energyAt(a, openAt) }));
      if (!field.length) continue;
      const runners = assign(round.lineup, round.hash, field);
      const house = houseStake(round.hash);
      const day = dayOf(openAt);
      if (s.day.day !== day) s.day = { day, paid: 0 };
      const name = (i: number) => round.lineup.entrants[i].name;
      const run: StakedRun = { slot, at: round.info.lockAt, house, winner: name(round.winner), runs: [], paid: 0 };
      for (const [i, id] of runners) {
        const a = s.animals[id];
        const won = i === round.winner;
        if (won) {
          run.paid = rewardFor(house, energyAt(a, openAt), s.day.paid);
          s.day.paid += run.paid;
          if (run.paid > 0) s.owed.push({ wallet: a.wallet, amount: run.paid, ref: `stake:win:${game}:${slot}`, slot });
        }
        Object.assign(a, afterRun(a, openAt), { lastRun: slot });
        run.runs.push({ asset: a.asset, ref: a.ref, wallet: a.wallet, as: name(i), won });
      }
      s.recent = [run, ...s.recent].slice(0, RECENT);
    }
    // taken out of the contract: it stops playing, and keeps its tiredness until it has rested
    for (const a of playing) if (!since.has(animalKey(a))) a.playing = null;
    return { changed: true, upToDate };
  }

  function tidy(s: Stable) {
    const now = d.now();
    for (const [id, a] of Object.entries(s.animals)) if (a.playing === null && energyAt(a, now) >= STABLE.energy.full) delete s.animals[id];
    const kept = new Set(Object.values(s.animals).map((a) => `${a.asset}:${a.wallet}`));
    for (const key of Object.keys(s.held)) if (!kept.has(key)) delete s.held[key];
  }

  /** is anything waiting to be counted or paid? */
  const waiting = (game: LiveGame, s: Stable) => s.owed.length > 0 || slotInfo(game, nextStakedSlot(game, s.through)).lockAt < d.now();

  return {
    /** the game's stable, with every shown round counted; `late` when some couldn't be yet */
    async view(game: LiveGame): Promise<Stable & { late: boolean }> {
      const s = await read(game);
      if (!waiting(game, s)) return { ...s, late: false };
      try {
        return await change(game, async (fresh, save) => {
          await pay(game, fresh, save);
          const r = await catchUp(game, fresh);
          if (r.changed) {
            tidy(fresh);
            await save();
            await pay(game, fresh, save);
          }
          return { ...fresh, late: !r.upToDate };
        });
      } catch (e) {
        if (!(e instanceof StableError)) console.error("[stable]", game, e instanceof Error ? e.message.slice(0, 200) : e);
        return { ...s, late: true };
      }
    },

    /** send an animal in, or let it rest */
    async set(game: LiveGame, wallet: string, asset: StakeAssetId, ref: string, on: boolean): Promise<Stable> {
      if (STAKE_ASSETS[asset].role !== "fighter" || STAKE_ASSETS[asset].game !== game) throw new StableError("wrong-game", "that one doesn't play in this game");
      const who = wallet.toLowerCase();
      return change(game, async (s, save) => {
        await pay(game, s, save);
        await catchUp(game, s);
        await save();
        await pay(game, s, save);
        const now = d.now();
        // a round that is open or being shown was entered as things stood when it opened
        const { openAt } = slotInfo(game, nextStakedSlot(game, s.through));
        if (openAt <= now && Object.values(s.animals).some((a) => a.playing !== null && a.playing <= openAt))
          throw new StableError("busy", "a staked round is on. you can change this when it's over, in a few minutes");
        const id: AnimalId = { asset, ref, wallet: who };
        const key = animalKey(id);
        const a: Animal = s.animals[key] ?? { ...id, playing: null, energy: STABLE.energy.full, at: now, lastRun: -1 };
        if (on && (a.playing === null || a.wallet !== who)) {
          const others = Object.values(s.animals).filter((x) => x.playing !== null);
          if (others.filter((x) => x.wallet === who).length >= STABLE.maxPlaying) throw new StableError("too-many", `a wallet can have ${STABLE.maxPlaying} animals playing in a game`);
          if (others.length >= STABLE.maxStable) throw new StableError("too-many", "the stable is full right now, try again later");
          if (isTokenAsset(asset)) {
            const t = await d.chain.tokens(asset, who);
            if (Number(ref) >= t.entries) throw new StableError("not-staked", "that million isn't staked by this wallet yet. a new stake takes a few seconds to count");
            s.held[`${asset}:${who}`] = { held: t.held.toString(), at: t.at };
          } else if ((await d.chain.nft(asset, ref))?.staker !== who) throw new StableError("not-staked", "that NFT isn't staked by this wallet yet. a new stake takes a few seconds to count");
          s.animals[key] = { ...a, wallet: who, playing: now };
        } else if (!on && a.wallet === who) s.animals[key] = { ...a, playing: null };
        tidy(s);
        await save();
        return s;
      });
    },
  };
}
