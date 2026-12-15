import type { Metadata } from "next";
import { ArenaGame } from "@/games/arena/ui/ArenaGame";

export const metadata: Metadata = {
  title: "molandak derby",
  description: "six molandaks, one track. back a racer with SIMP Points; every race can be checked.",
};

export default function MolandakRacePage() {
  return <ArenaGame game="molandak-race" />;
}
