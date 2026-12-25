import type { Metadata } from "next";
import { unstable_cache } from "next/cache";
import { Hero } from "@/components/home/Hero";
import { Earn, House, Lore, Portraits, Finale } from "@/components/home/Sections";
import { SITE } from "@/lib/config";
import { newArtwork } from "@/lib/server/nftUpdates";

/** a page's own openGraph replaces the layout's as a whole, so its picture and the site's name are here again */
export const metadata: Metadata = {
  openGraph: {
    title: "Simp Cult: the cult on Monad",
    description: "A live arena and casino, played for SIMP Points. Check in, post and share alpha to earn them. Simp Cult on Monad.",
    url: SITE.url,
    siteName: SITE.name,
    images: [
      {
        url: "/media/og/simpcult-og-v1.jpg",
        width: 1200,
        height: 630,
        alt: "Simp Cult: his face behind her mask. The heart is his, the mask is hers.",
      },
    ],
  },
};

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
