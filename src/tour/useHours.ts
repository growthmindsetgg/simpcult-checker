"use client";
import { useSyncExternalStore } from "react";
import { type OfficeMode, officeMode } from "./hours";

export type Hours = { mode: OfficeMode; at: string };
let hours: Hours | null = null;

/** the visitor's clock, read once per page load (the office shouldn't change its mind mid-visit) */
function read(): Hours {
  if (hours) return hours;
  const now = new Date();
  // ?hour=2 shows the office at another time, for checking the three states in development
  const asked = process.env.NODE_ENV !== "production" ? new URLSearchParams(window.location.search).get("hour") : null;
  if (asked) now.setHours(Number(asked));
  hours = { mode: officeMode(now.getHours()), at: new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(now) };
  return hours;
}
const never = () => () => {};
/** null on the server and in the first render */
export const useHours = () => useSyncExternalStore(never, read, () => null);
