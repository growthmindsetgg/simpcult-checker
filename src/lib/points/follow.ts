import "server-only";
import { TEAM } from "@/lib/config";
import { credit, normAddr } from "./ledger";
import { HttpError } from "./http";
import { K } from "./keys";
import { store } from "./store";
import { verifiedHandle } from "./xhandle";

/**
 * Points for following an account on X from the casino tour.
 *
 * X has no free way to look up who follows whom, so nothing here checks the follow, and no page
 * says it does. What is checked: the wallet has an X account linked (xhandle.ts, a real post from
 * that account), and each account pays once per target, whichever wallet it is linked to.
 * These points can be played with but never count for a leaderboard, like every plain credit.
 */
export const FOLLOWS: Readonly<Record<string, { handle: string; points: number }>> = {
  monad: { handle: "monad", points: 500 },
  categorylabs: { handle: "category_xyz", points: 500 },
  ...Object.fromEntries(TEAM.map((t) => [t.handle.toLowerCase(), { handle: t.handle, points: 1000 }])),
};
const TARGETS = Object.keys(FOLLOWS);

export async function followState(addr: string): Promise<{ xLinked: boolean; done: string[] }> {
  const a = normAddr(addr);
  const [x, paid] = await Promise.all([verifiedHandle(a), store().hmgetStr(K.follows(a), TARGETS)]);
  return { xLinked: !!x, done: TARGETS.filter((_, i) => paid[i] !== null) };
}

/** the points paid by this call; 0 when this wallet already had them */
export async function claimFollow(addr: string, target: string): Promise<number> {
  const a = normAddr(addr);
  if (!Object.hasOwn(FOLLOWS, target)) throw new HttpError(400, "Unknown account.");
  const { handle, points } = FOLLOWS[target];
  const [paid] = await store().hmgetStr(K.follows(a), [target]);
  if (paid !== null) return 0;
  const x = await verifiedHandle(a);
  if (!x) throw new HttpError(403, "Link your X account first.");
  // the X account is taken first, for good; asking again after a crash finds its own name and goes on
  const key = K.followedBy(x.handle, target);
  if (!(await store().set(key, a, { nx: true })) && (await store().get<string>(key)) !== a)
    throw new HttpError(409, "This X account already got these points on another wallet.");
  const r = await credit(a, points, "follow", `follow:${target}`, { keepRef: true, meta: { handle } });
  await store().hsetStr(K.follows(a), target, String(Date.now()));
  return r.duplicate ? 0 : points;
}
