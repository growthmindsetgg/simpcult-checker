import { unstable_cache } from "next/cache";
import { Hero } from "@/components/home/Hero";
import { Earn, House, Lore, Portraits, Finale } from "@/components/home/Sections";
import { newArtwork } from "@/lib/server/nftUpdates";

/** does the NFT contract show the new artwork? One answer for all visitors, looked at again every ten minutes */
const looksNew = unstable_cache(newArtwork, ["new-artwork"], { revalidate: 600 });
/** the page never waits longer than this for it, and never fails over it: the first portraits will do */
const PATIENCE = 1200;

export default async function Home() {
  const fresh = await Promise.race([looksNew(), new Promise<false>((r) => setTimeout(r, PATIENCE, false))]).catch(() => false);
  return (
    <>
      <Hero />
      <Earn />
      <House />
      <Lore />
      <Portraits fresh={fresh} />
      <Finale />
    </>
  );
}
