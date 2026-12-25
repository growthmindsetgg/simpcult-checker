import type { Metadata } from "next";
import Link from "next/link";
import { BlackjackGame } from "@/games/blackjack/ui/BlackjackGame";
import { TableBots } from "@/games/bots/TableBots";

// the layout's template adds " · Simp Machine"
export const metadata: Metadata = {
  title: "21",
  description: "Blackjack with six decks, played with SIMP Points. Blackjack pays 3 to 2, and every hand can be checked.",
};

export default function BlackjackPage() {
  return (
    <section className="relative w-full">
      {/* the same placard as the machine's page: top-left on desktop, a compact plum plate on phones */}
      <header className="pointer-events-none [@media(max-height:420px)]:sr-only absolute left-[max(var(--gutter),env(safe-area-inset-left))] lg:left-[max(var(--gutter),calc((100%-1200px)/2))] top-[76px] z-20 grid justify-items-start gap-1 rounded-[10px] border border-[rgba(217,168,69,0.3)] bg-[rgba(33,15,48,0.9)] px-3.5 py-2.5 sm:top-[96px] sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 [&_a]:pointer-events-auto">
        <nav aria-label="breadcrumb" className="text-[14px] [@media(max-height:420px)]:hidden">
          <Link href="/games" className="link tap">
            All games
          </Link>
        </nav>
        <h1 className="t-h1 max-sm:!text-[22px] max-sm:!tracking-[-0.01em] sm:[text-shadow:0_2px_18px_rgb(14_9_28/0.85)]">21</h1>
      </header>
      <BlackjackGame />
      <TableBots game="blackjack" />
    </section>
  );
}
