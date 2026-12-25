"use client";

import { useLinkStatus } from "next/link";

/** inside a <Link> in the header: marks that its page is on the way (the bar's gold line, chrome.module.css) */
export function LinkPending() {
  return <span hidden data-pending={useLinkStatus().pending || undefined} />;
}
