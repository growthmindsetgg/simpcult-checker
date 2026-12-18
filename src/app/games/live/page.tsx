import type { Metadata } from "next";
import { LiveArena } from "@/games/arena/ui/LiveArena";

export const metadata: Metadata = {
  title: "live arena",
  description: "three live games, everyone watching: chog fight, the molandak derby and moncock fight each run a round every 5 minutes, staggered so one is on while the other two take bets. back a fighter or racer with SIMP Points.",
};

export default function LiveArenaPage() {
  return <LiveArena />;
}
