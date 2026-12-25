"use client";

import { useEffect, useRef, useState } from "react";

const DIGITS = "0123456789";

/**
 * A number whose digits roll into place like a counter: the last two steps when it is first seen, so a
 * wrong number never stands there, and after that only the digits that changed. Screen readers get the
 * plain text. Under reduced motion globals.css takes the time out of every roll; the delay goes here.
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
          <span key={key} aria-hidden className="relative inline-block h-[1em] overflow-hidden [mask-image:linear-gradient(transparent,#000_8%_92%,transparent)]">
            {/* gives the column its width and its baseline */}
            <span className="invisible">0</span>
            <span
              className="absolute inset-x-0 top-0 flex flex-col text-center transition-[transform,opacity] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:delay-0!"
              style={{ transform: `translateY(${-(seen ? n : Math.max(0, n - 2))}em)`, opacity: seen ? 1 : 0, transitionDuration: "700ms", transitionDelay: `${Math.min(i, 8) * 25}ms` }}
            >
              {[...DIGITS].map((d) => <span key={d} className="h-[1em]">{d}</span>)}
            </span>
          </span>
        );
      })}
    </span>
  );
}
