import collection from "./collection.json" with { type: "json" };
import { IDS, NFT_HOST, paths, type NftDetails } from "./media";

const rows = collection.rows as Record<string, number[] | undefined>;

/** a founder who hasn't said yes to their picture yet: the NFT shows a closed curtain */
export const isCovered = (id: number) => !rows[id];

/** the details of one NFT, or null for a number that doesn't exist */
export function detailsOf(id: number): NftDetails | null {
  if (!IDS.includes(id)) return null;
  const row = rows[id];
  const p = paths(id, !row);
  const attributes: NftDetails["attributes"] = [];
  if (row) for (let i = 1; i < row.length; i += 2) attributes.push({ trait_type: collection.traits[row[i]], value: collection.values[row[i]][row[i + 1]] });
  else attributes.push({ trait_type: "Edition", value: "Legendary 1/1" }, { trait_type: "Curtain", value: "Closed" });
  return {
    name: `Simp Cult #${id}`,
    description: "One of 421 Simp Cult masks. Every face is different.",
    image: NFT_HOST + p.still,
    ...(p.move && { animation_url: NFT_HOST + p.move }),
    external_url: NFT_HOST,
    background_color: row ? collection.colours[row[0]] : "5b1fa8",
    attributes,
  };
}
