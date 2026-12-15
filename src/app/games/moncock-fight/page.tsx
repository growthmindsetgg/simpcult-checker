import type { Metadata } from "next";
import { ArenaGame } from "@/games/arena/ui/ArenaGame";

export const metadata: Metadata = {
  title: "moncock fight",
  description: "gloves on, feathers up. back a fighter with SIMP Points; every fight can be checked.",
};

export default function MoncockFightPage() {
  return <ArenaGame game="moncock-fight" />;
}
