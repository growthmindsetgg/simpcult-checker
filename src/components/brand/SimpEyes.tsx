import { useId } from "react";
import { SIMP_EYES as E } from "@/lib/brand/marks";

/**
 * The "his & hers eyes" logo (the brand's V5 mark), cropped to the artwork (3:2). The brow and the
 * lashes are near-black ink, so on the site's dark grounds they wear a light outline; pass
 * `outline={null}` on a light ground. Decorative unless it gets a `title`.
 */
export function SimpEyes({ className, title, outline = E.halo }: { className?: string; title?: string; outline?: string | null }) {
  const id = `eyes${useId().replace(/\W/g, "")}`;
  const halo = outline ? { fill: "none", stroke: outline, strokeLinecap: "round", strokeLinejoin: "round" } as const : null;
  const eye = E.line + 2 * E.haloW;
  return (
    <svg viewBox={E.box.join(" ")} className={className} {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}>
      <clipPath id={id}>
        <path d={E.her} />
      </clipPath>
      <clipPath id={`${id}b`}>
        <path d={E.his} />
      </clipPath>
      {halo && (
        <g {...halo}>
          <path d={E.lashes} strokeWidth={2 * E.haloW} />
          <path d={E.her} strokeWidth={eye} />
          <path d={E.his} strokeWidth={eye} />
          <path d={E.brow} strokeWidth={E.browW + 2 * E.haloW} />
        </g>
      )}
      <path d={E.lashes} fill={E.ink} />
      <path d={E.her} fill={E.white} />
      <g clipPath={`url(#${id})`}>
        <circle cx={E.herPupil[0]} cy={E.herPupil[1]} r={E.herPupil[2]} fill={E.pupil} />
        <circle cx={E.lid[0]} cy={E.lid[1]} r={E.lid[2]} fill={E.pink} stroke={E.ink} strokeWidth={E.lidLine} />
      </g>
      <path d={E.her} fill="none" stroke={E.ink} strokeWidth={E.line} />
      <path d={E.his} fill={E.white} />
      <circle cx={E.hisPupil[0]} cy={E.hisPupil[1]} r={E.hisPupil[2]} fill={E.pupil} clipPath={`url(#${id}b)`} />
      <path d={E.his} fill="none" stroke={E.ink} strokeWidth={E.line} />
      <path d={E.brow} fill="none" stroke={E.ink} strokeWidth={E.browW} strokeLinecap="round" />
    </svg>
  );
}
