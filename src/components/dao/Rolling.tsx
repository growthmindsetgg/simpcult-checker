"use client";

import { useEffect, useRef, useState } from "react";

const DIGITS = "0123456789";

/**
 * A number whose digits roll into place like a counter: up from zero the first time it is seen, and only
 * the digits that changed after that. Screen readers get the plain text. Reduced motion (globals.css)
 * makes every roll instant.
 */
export function Rolling({ text, className = "" }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const watch = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { threshold: 0.2 });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const chars = [...text];
  // keyed from the point outwards, so $999.99 to $1,000.01 adds a column on the left and keeps the rest
  const point = chars.includes(".") ? chars.lastIndexOf(".") : chars.length;
  return (
    <span ref={ref} className={`inline-flex whitespace-nowrap leading-none ${className}`}>
      <span className="sr-only">{text}</span>
      {chars.map((c, i) => {
        const key = `${point - i}`;
        const n = DIGITS.indexOf(c);
        if (n < 0) return <span key={`${key}${c}`} aria-hidden>{c}</span>;
        return (
          <span key={key} aria-hidden className="relative inline-block h-[1em] overflow-hidden">
            {/* gives the column its width and its baseline */}
            <span className="invisible">0</span>
            <span
              className="absolute inset-x-0 top-0 flex flex-col text-center transition-transform ease-[cubic-bezier(0.16,1,0.3,1)]"
              style={{ transform: `translateY(${seen ? -n : 0}em)`, transitionDuration: "1500ms", transitionDelay: `${Math.min(i, 8) * 55}ms` }}
            >
              {[...DIGITS].map((d) => <span key={d} className="h-[1em]">{d}</span>)}
            </span>
          </span>
        );
      })}
    </span>
  );
}
