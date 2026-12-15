import type { Metadata } from "next";
import { ArenaGame } from "@/games/arena/ui/ArenaGame";

export const metadata: Metadata = {
  title: "chog fight",
  description: "two chogs, one ring. back a fighter with SIMP Points; every fight can be checked.",
};

export default function ChogFightPage() {
  return <ArenaGame game="chog-fight" />;
}
