import type { Metadata } from "next";
import Link from "next/link";
import { AtmPanel } from "@/components/atm/AtmPanel";
import { PageHeader } from "@/components/PageHeader";
import { SpinPack } from "@/components/staking/SpinPack";
import { SPINS, priceTime } from "@/lib/shop/prices";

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
      <div id="spins" className="glass mt-6 grid gap-3 p-6">
        <h2 className="t-h3">Out of slot spins?</h2>
        <p>
          {SPINS.mon} MON adds {SPINS.spins} spins at once. It goes straight to the Simp treasury. There are ways to get more every day too: see <Link className="link" href="/stake">Stake and earn</Link>.
        </p>
        <SpinPack />
      </div>
    </section>
  );
}
