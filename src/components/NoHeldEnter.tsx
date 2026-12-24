"use client";

import { useEffect } from "react";

/**
 * A held-down Enter presses the focused button again and again, so one key and a paperweight could
 * spin all night. Only the first press counts; pressing Enter each time works as always.
 */
export function NoHeldEnter() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat && e.key === "Enter" && (e.target as HTMLElement | null)?.closest?.("button, [role=button]")) e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return null;
}
