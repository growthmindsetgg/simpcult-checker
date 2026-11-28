"use client";
/**
 * The visitor's "3D on / off" switch. Phones start on the poster and the DOM machine (see
 * quality.ts); this opts them into the live room, and lets a laggy desktop opt out. The choice is
 * persisted in localStorage and applied at once. Hidden where WebGL isn't available at all.
 *
 * The tier is only known on the client, after hydration, so until then the button
 * holds its place, invisible and inert, from the server HTML on: appearing later would push the
 * hero copy (it wraps onto its own line on a phone) and count as a layout shift.
 */
import { useMounted } from "@/lib/useMounted";
import { canRun3D, set3D, useTier } from "./quality";

export function ThreeDToggle({
  className = "",
  disabled = false,
  onChange,
}: {
  className?: string;
  disabled?: boolean;
  onChange?: (on: boolean) => void;
}) {
  const mounted = useMounted();
  const tier = useTier();
  const known = mounted && tier !== null;
  if (known && (!canRun3D() || tier.reason === "forced")) return null;
  const on = known && tier.quality !== "low";
  return (
    <button
      type="button"
      className={className}
      style={known ? undefined : { visibility: "hidden" }}
      aria-hidden={known ? undefined : true}
      tabIndex={known ? undefined : -1}
      aria-pressed={on}
      disabled={disabled || !known}
      title={on ? "Turn the 3D room off (lighter on battery and older phones)" : "Turn the 3D room on"}
      onClick={() => {
        set3D(!on);
        onChange?.(!on);
      }}
    >
      3D <span aria-hidden>{on ? "on" : "off"}</span>
    </button>
  );
}
