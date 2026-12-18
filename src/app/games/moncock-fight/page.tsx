import { redirect } from "next/navigation";

/** the arena games are live-only now: each has its own shared round every 5 minutes on /games/live */
export default function ArenaGamePage() {
  redirect("/games/live?game=moncock-fight");
}
