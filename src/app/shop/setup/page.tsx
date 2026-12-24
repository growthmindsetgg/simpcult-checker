import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { currentLaunch } from "@/lib/server/treasury";
import { shopAddress } from "@/lib/shop/contract";
import { OpenShop } from "./OpenShop";

export const metadata: Metadata = { title: "Open the shop", robots: { index: false } };
export const dynamic = "force-dynamic";

/** One transaction, once, after the treasury owns the NFT contract: it puts the shop on Monad. */
export default async function ShopSetupPage() {
  const treasury = await currentLaunch().then(
    (l) => l?.treasury ?? null,
    () => undefined,
  );
  return (
    <section className="page max-w-3xl">
      <PageHeader
        title="Open the shop"
        lead="The shop takes MON for sPoints and billboard adverts, and passes every payment on to the Simp treasury in the same transaction. It has no owner and keeps nothing."
      />
      <OpenShop treasury={treasury} shop={treasury ? shopAddress(treasury) : undefined} />
    </section>
  );
}
