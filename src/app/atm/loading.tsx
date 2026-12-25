import { PageHeader } from "@/components/PageHeader";

/** the real heading and a quiet machine at its real height, so the footer stays where it will be */
export default function AtmLoading() {
  return (
    <section className="page max-w-5xl" aria-busy="true">
      <PageHeader title="Low on points?" lead="Swap stablecoins to MON right here through Dirol, then buy sPoints with MON. They play like Points in every game." />
      <div className="glass mt-8 h-[2060px] sm:h-[1590px] min-[820px]:h-[1106px]" />
    </section>
  );
}
