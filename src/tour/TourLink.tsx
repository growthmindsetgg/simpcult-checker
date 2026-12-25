"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useTier } from "@/casino/quality";
import { loadScene } from "./load";
import type { StopId } from "./plan";

/**
 * A link to /tour, or to one stop of it. Nothing of the tour is fetched because the link is on
 * screen: the page and its rooms start loading when a mouse or the keyboard reaches it (on touch,
 * with the tap itself).
 */
export function TourLink({ at, className, children }: { at?: StopId; className?: string; children: ReactNode }) {
  const tier = useTier();
  const router = useRouter();
  const href = at ? `/tour?at=${at}` : "/tour";
  const warm = () => {
    router.prefetch(href);
    if (tier && tier.quality !== "low" && !tier.lean) void loadScene().catch(() => {});
  };
  return (
    <Link href={href} prefetch={false} className={className} onPointerEnter={(e) => e.pointerType === "mouse" && warm()} onFocus={(e) => e.currentTarget.matches(":focus-visible") && warm()}>
      {children}
    </Link>
  );
}
