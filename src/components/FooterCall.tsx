"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import s from "./chrome.module.css";

/** the closing call to check in, folded into the footer (hidden where you already are: the portal) */
export function FooterCall() {
  const path = usePathname();
  if (path.startsWith("/portal")) return null;
  return (
    <div className={s.footCall}>
      <p>Your streak starts with your first check-in. Come back every day to keep it going.</p>
      <div className={s.footKeys}>
        <Link href="/portal" className="btn btn-primary">
          Check in
        </Link>
        <Link href="/games/slot" className={s.footQuiet}>
          Play the slot
        </Link>
      </div>
    </div>
  );
}
