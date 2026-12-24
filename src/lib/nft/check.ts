import { IDS, NFT_HOST, type NftDetails } from "./media";

export type Check = { done: number; of: number; problems: string[]; running: boolean };

/** how many are asked for at once */
const AT_ONCE = 16;

/**
 * Every NFT's details are read one by one and its picture and video looked up, on this site's own copy
 * of the files. `tell` hears about the progress.
 */
export async function checkFiles(tell: (c: Check) => void, ask: typeof fetch = fetch): Promise<Check> {
  const c: Check = { done: 0, of: IDS.length, problems: [], running: true };
  const queue = [...IDS];
  tell({ ...c });
  const file = async (url: string | undefined, type: string) => {
    if (!url?.startsWith(`${NFT_HOST}/`)) return false;
    const r = await ask(url.slice(NFT_HOST.length), { method: "HEAD" });
    return r.ok && !!r.headers.get("content-type")?.startsWith(type);
  };
  const one = async (id: number): Promise<string | null> => {
    const r = await ask(`/nft/${id}`, { cache: "no-store" });
    if (!r.ok) return "its details are missing";
    const d = (await r.json()) as NftDetails;
    if (d.name !== `Simp Cult #${id}` || !d.attributes?.length) return "its details are wrong";
    if (!(await file(d.image, "image/"))) return "its picture is missing";
    if (d.animation_url && !(await file(d.animation_url, "video/"))) return "its video is missing";
    return null;
  };
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let id = queue.shift(); id; id = queue.shift()) {
        // a dropped connection gets a second try before it counts
        const why = await one(id).catch(() => one(id!)).catch(() => "it couldn’t be read");
        if (why) c.problems.push(`#${id}: ${why}`);
        c.done++;
        if (c.done % 8 === 0) tell({ ...c });
      }
    }),
  );
  c.running = false;
  tell({ ...c });
  return c;
}
