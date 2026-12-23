"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "@/components/Icon";
import { AnimatePresence, motion } from "@/components/motion";

/** one numbered step; only the current one is open, finished ones keep a line saying what came out */
export function Step({ n, step, title, summary, children }: { n: number; step: number; title: string; summary?: ReactNode; children: ReactNode }) {
  const active = step === n;
  const done = step > n;
  const heading = useRef<HTMLHeadingElement>(null);
  const prev = useRef(step);
  // when a step opens because of something done here, take the reader there; never on load
  useEffect(() => {
    if (prev.current !== step && active && prev.current > 0) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.closest("li")?.scrollIntoView({ block: "nearest" });
    }
    prev.current = step;
  }, [step, active]);
  return (
    <li className={`relative scroll-mt-28 rounded-[var(--r-lg)] p-5 sm:p-6 ${active ? "glass" : "border border-line"}`} aria-current={active ? "step" : undefined}>
      <div className="flex items-center gap-3">
        <span
          className={`mono grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${
            done ? "bg-ok/15 text-ok ring-1 ring-ok/40" : active ? "bg-gold text-ink" : "bg-bg-2 text-mute ring-1 ring-line-strong"
          }`}
          aria-hidden
        >
          {done ? <Icon name="check" className="h-3.5 w-3.5" /> : n}
        </span>
        <h2 ref={heading} tabIndex={-1} className={`t-h3 text-[19px] outline-none ${!active && !done ? "!text-mute" : ""}`}>
          <span className="sr-only">Step {n}: </span>
          {title}
          {done && <span className="sr-only"> (done)</span>}
        </h2>
      </div>
      {done && summary && <div className="mt-2 text-[14px] text-dim sm:pl-10">{summary}</div>}
      <AnimatePresence initial={false}>
        {active && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25 }} className="overflow-hidden">
            <div className="mt-4 space-y-4 sm:pl-10">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}
