import "server-only";
import { TEAM } from "@/lib/config";
import { seasonAt } from "./config";
import { HttpError } from "./http";
import { K } from "./keys";
import { credit, normAddr } from "./ledger";
import { withinLimit } from "./limit";
import { seasonEarners } from "./season";
import { store } from "./store";
import { mySubmissions } from "./submissions";
import { readPost } from "./x";
import { verifiedHandle, type XHandle } from "./xhandle";

/**
 * Points for following an account on X from the casino tour.
 *
 * X has no free way to look up who follows whom, so nothing here checks the follow, and no page
 * says it does. What is checked: the wallet has an X account linked (xhandle.ts, a real post from
 * that account), and each account pays once per target, whichever wallet it is linked to and
 * whatever it is called by then (`rewardName`).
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

/** what the account behind a post is called now, in lower case; null when X no longer shows the post */
async function nameNow(handle: string, post: string): Promise<string | null> {
  const url = `https://x.com/${handle}/status/${post}`;
  let r = await readPost(url);
  if (!r.ok && r.reason === "unreachable") r = await readPost(url);
  if (r.ok) return r.authorHandle.toLowerCase();
  if (r.reason === "gone") return null;
  console.warn("follow: X gave no answer for post", post);
  throw new HttpError(503, "X isn’t answering right now. Try again in a minute.", "cant_read");
}

/** a post known to be by the linked account: the one that proved it, or for older links one that was paid */
async function postOf(a: string, x: XHandle): Promise<string | undefined> {
  if (x.post) return x.post;
  const same = (h?: string) => h?.toLowerCase() === x.handle.toLowerCase();
  return (await mySubmissions(a, 10)).find((s) => s.tweetId && s.handleVerified && s.status === "approved" && same(s.handle))?.tweetId;
}

const entryOf = (x: XHandle, post: string) => `${x.handle.toLowerCase()}:${post}`;

/** once: whoever had a follow reward before posts were kept, as far as a paid post of theirs is known */
async function listEarlier(): Promise<void> {
  if (await store().get(K.followListed())) return;
  for (const { address } of await seasonEarners(seasonAt())) {
    if ((await store().hmgetStr(K.follows(address), TARGETS)).every((t) => t === null)) continue;
    const x = await verifiedHandle(address);
    const post = x && (await postOf(address, x));
    if (post) await store().saddEach(K.followPosts(), [entryOf(x, post)]);
  }
  await store().set(K.followListed(), Date.now());
}

const READS_AT_ONCE = 8;

/**
 * The name an X account's rewards are kept under: the one it had at its first reward, for good.
 *
 * X's free lookup knows no account number, but on an old post it shows the account's present name.
 * So an account that asks for the first time is compared with every account that was paid before: a
 * post of theirs that now shows the asker's name makes them the same account. Two accounts that have
 * different names at the same moment stay two accounts whatever they are called later, so this is
 * asked once per linked account, and only the post it was linked with has to be remembered. A deleted
 * post can't be asked; its account then counts under the name it had.
 */
async function rewardName(mine: string, own: string | null): Promise<string> {
  const [known] = own ? await store().hmgetStr(K.followNames(), [own]) : [null];
  if (known) return known;
  await listEarlier();
  const left = (await store().smembers(K.followPosts())).filter((e) => e !== own);
  let same: string | undefined;
  let failed: unknown;
  const look = async () => {
    for (let e = left.pop(); e && !same && !failed; e = left.pop()) {
      const [handle, post] = e.split(":");
      if (((await nameNow(handle, post)) ?? handle) === mine) same = e;
    }
  };
  await Promise.all(Array.from({ length: READS_AT_ONCE }, () => look().catch((e) => void (failed ??= e))));
  if (same) return (await store().hmgetStr(K.followNames(), [same]))[0] ?? same.split(":")[0];
  // one that couldn't be asked might be the one
  if (failed) throw failed;
  return mine;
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
  if (!(await withinLimit("follow", a, 30, 600))) throw new HttpError(429, "Too many tries. Wait a few minutes and try again.", "rate_limited");
  const post = await postOf(a, x);
  const now = post && (await nameNow(x.handle, post));
  if (now && now !== x.handle.toLowerCase()) throw new HttpError(409, `Your X account is called @${now} now. Link that name in your portal first.`, "renamed");
  const own = post ? entryOf(x, post) : null;
  const name = await rewardName(x.handle.toLowerCase(), own);
  // the X account is taken first, for good; asking again after a crash finds its own name and goes on
  const key = K.followedBy(name, target);
  if (!(await store().set(key, a, { nx: true })) && (await store().get<string>(key)) !== a)
    throw new HttpError(409, "This X account already got these points on another wallet.");
  if (own) {
    // the post first: the name counts as settled, and is never compared again, once others can find the post
    await store().saddEach(K.followPosts(), [own]);
    await store().hsetStr(K.followNames(), own, name);
  }
  const r = await credit(a, points, "follow", `follow:${target}`, { keepRef: true, meta: { handle } });
  await store().hsetStr(K.follows(a), target, String(Date.now()));
  return r.duplicate ? 0 : points;
}
