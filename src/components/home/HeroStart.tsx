"use client";

import Link from "next/link";
import { useSession } from "@/lib/useSession";

/**
 * The hero's one lit key. The server HTML points at /join (the signed-out answer) and it swaps
 * to /portal once a session resolves: no opacity gate, so the hero paints exactly as before.
 */
export function HeroStart() {
  const { session } = useSession();
  return (
    <Link href={session ? "/portal" : "/join"} className="btn btn-primary btn-lg">
      Start earning
    </Link>
  );
}
