import type { Metadata } from "next";
import { TourPage } from "@/tour/TourPage";

export const metadata: Metadata = {
  title: "Walk the casino",
  description: "A walk through the Simp Cult casino in 3D: the tables, the arena, the ecosystem board, the NFT wall, the Monad Museum and the office.",
};

export default function Page() {
  return <TourPage />;
}
