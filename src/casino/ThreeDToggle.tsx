"use client";
/**
 * The visitor's "3D on / off" switch. Phones start on the poster and the DOM machine (see
 * quality.ts); this opts them into the live room, and lets a laggy desktop opt out. The choice is
 * persisted in localStorage and applied at once. Hidden where WebGL isn't available at all.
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
  if (!mounted || !tier || !canRun3D() || tier.reason === "forced") return null;
  const on = tier.quality !== "low";
  return (
    <button
      type="button"
      className={className}
      aria-pressed={on}
      disabled={disabled}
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
