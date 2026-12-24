import type { Metadata } from "next";
import { RouletteGame } from "@/games/roulette/ui/RouletteGame";
import { TableBots } from "@/games/bots/TableBots";

export const metadata: Metadata = {
  title: "Roulette",
  description: "Single-zero roulette, played with SIMP Points. Every number can be checked.",
};

export default function RoulettePage() {
  return (
    <section className="relative w-full">
      <RouletteGame />
      <TableBots game="roulette" />
    </section>
  );
}
