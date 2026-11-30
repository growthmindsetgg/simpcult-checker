import type { Metadata } from "next";
import { RouletteGame } from "@/games/roulette/ui/RouletteGame";

export const metadata: Metadata = {
  title: "roulette",
  description: "single-zero roulette in the back room. bet with SIMP Points; every number can be checked.",
};

export default function RoulettePage() {
  return (
    <section className="relative w-full">
      <RouletteGame />
    </section>
  );
}
