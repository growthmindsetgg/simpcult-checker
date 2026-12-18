import type { Metadata } from "next";
import { LiveArena } from "@/games/arena/ui/LiveArena";

export const metadata: Metadata = {
  title: "live arena",
  description: "one round, everyone watching: chog fight, the molandak derby and moncock fight take turns every 5 minutes. back a fighter or racer with SIMP Points.",
};

export default function LiveArenaPage() {
  return <LiveArena />;
}
