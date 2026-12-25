import type { Metadata } from "next";
import { AtmPanel } from "@/components/atm/AtmPanel";
import { PageHeader } from "@/components/PageHeader";
import { priceTime } from "@/lib/shop/prices";

export const metadata: Metadata = {
  title: "Dirol ATM",
  description: "Turn USDC or AUSD into MON, and MON into sPoints to play with.",
};

export default function AtmPage() {
  return (
    <section className="page max-w-5xl">
      <PageHeader title="Low on points?" lead="Swap stablecoins to MON right here through Dirol, then buy sPoints with MON. They play like Points in every game." />
      <div className="mt-8">
        <AtmPanel at={priceTime()} />
      </div>
    </section>
  );
}
