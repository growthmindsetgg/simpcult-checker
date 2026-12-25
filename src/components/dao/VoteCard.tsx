"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Item, Spotlight } from "@/components/motion";

/**
 * One vote in the lists on /dao, a proposal or a poll. `wide`: it is the only one in its list, so it takes
 * the whole row, with what it is about on the left and the count on the right.
 */
export function VoteCard({ href, label, pill, title, text, line, foot, wide, children }: {
  href: string;
  label: string;
  pill: ReactNode;
  title: string;
  text: string;
  line?: string;
  foot: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Item className={wide ? "md:col-span-2" : "h-full"}>
      <Spotlight className="h-full">
        <Link href={href} className={`glass glass-hover flex h-full flex-col p-6 ${wide ? "md:grid md:grid-cols-[minmax(0,1fr)_340px] md:gap-x-10" : ""}`}>
          <div className="min-w-0">
            <div className="flex min-h-[26px] flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
              <span className="mono text-dim">{label}</span>
              {pill}
            </div>
            <h3 className="t-h3 mt-2 text-[17px] [overflow-wrap:anywhere]">{title}</h3>
            {text && <p className={`mt-3 line-clamp-2 text-[15px] leading-relaxed text-dim [overflow-wrap:anywhere] ${wide ? "md:line-clamp-3" : ""}`}>{text}</p>}
            {line && <p className="mt-3 text-[14px] text-text [overflow-wrap:anywhere]">{line}</p>}
          </div>
          <div className={`mt-6 flex min-w-0 flex-1 flex-col ${wide ? "md:mt-0" : ""}`}>
            <div className="flex-1 space-y-3 text-xs">{children}</div>
            <div className="mt-4 text-xs text-mute">{foot}</div>
          </div>
        </Link>
      </Spotlight>
    </Item>
  );
}
