import type { Metadata } from "next";
import Link from "next/link";
import { SlotGame } from "@/games/slot/ui/SlotGame";
import { TableBots } from "@/games/bots/TableBots";

export const metadata: Metadata = {
  // the site's name is the machine's too: the tab says which of the two this is
  title: { absolute: "Simp Machine: the slot" },
  description: "Three reels of Monad mascots, simp faces and SIMP wilds. Spin with SIMP Points; every result can be checked.",
};

export default function SlotPage() {
  return (
    <section className="relative w-full">
      {/* a real, visible h1. desktop: the one h1 token, top-left on empty wall. phones: the cabinet
          fills the frame, so the title shrinks to a placard instead of covering the lit sign (solid, not blurred:
          a backdrop blur over the live canvas re-renders every frame on the phone's GPU).
          short screens (phone landscape, 200% zoom; ≤480px tall): no room beside the lit sign, so the
          title stays for screen readers only and the breadcrumb goes (the nav links the games) */}
      <header data-slot-title className="pointer-events-none [@media(max-height:480px)]:sr-only absolute left-[max(var(--gutter),env(safe-area-inset-left))] lg:left-[max(var(--gutter),calc((100%-1200px)/2))] top-[76px] z-20 grid justify-items-start gap-1 rounded-[10px] border border-[rgba(217,168,69,0.3)] bg-[rgba(33,15,48,0.9)] px-3.5 py-2.5 sm:top-[96px] sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0 [&_a]:pointer-events-auto">
        <nav aria-label="breadcrumb" className="text-[14px] [@media(max-height:480px)]:hidden">
          <Link href="/games" className="link tap">
            All games
          </Link>
        </nav>
        <h1 className="t-h1 max-sm:!text-[22px] max-sm:!tracking-[-0.01em] sm:[text-shadow:0_2px_18px_rgb(14_9_28/0.85)]">
          Simp Machine
        </h1>
      </header>
      <SlotGame />
      <TableBots game="slot" />
    </section>
  );
}
