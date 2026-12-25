import type { Metadata } from "next";
import { LiveArena } from "@/games/arena/ui/LiveArena";

export const metadata: Metadata = {
  title: "Live arena",
  description: "Chog Fight, Moncock Fight and the Molandak Derby, live. Each runs a round every few minutes, and while one is on, the other two take bets. Back a fighter or a runner with SIMP Points.",
};

export default function LiveArenaPage() {
  return <LiveArena />;
}
