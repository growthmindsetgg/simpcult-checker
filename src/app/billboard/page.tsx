import type { Metadata } from "next";
import { BillboardDesk } from "@/components/billboard/BillboardDesk";
import { PageHeader } from "@/components/PageHeader";
import { BOARD_DAYS, PRICE_MON, TEXT_MAX } from "@/lib/billboard/rules";

const PRICE = PRICE_MON.toLocaleString("en-US");

export const metadata: Metadata = {
  title: "Derby billboard",
  description: `One line and a link on the Molandak Derby's LED boards for ${BOARD_DAYS} days, for ${PRICE} MON.`,
};

export default function BillboardPage() {
  return (
    <section className="page max-w-5xl">
      <PageHeader
        eyebrow="Advertise"
        title="Your line on the Derby board"
        lead={`Up to ${TEXT_MAX} characters and a link on the Molandak Derby's LED boards for ${BOARD_DAYS} days. It costs ${PRICE} MON.`}
      />
      <BillboardDesk />
    </section>
  );
}
