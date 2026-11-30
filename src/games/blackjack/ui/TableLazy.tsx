"use client";
/**
 * Client-only entry for the 3D table: its chunk (three, fiber, postprocessing and the table) is
 * fetched only on this route, after the page's load event and an idle moment, so it never
 * competes with the first paint (the server-rendered DOM table is the largest paint).
 */
import dynamic from "next/dynamic";
import { startTransition, useEffect, useState } from "react";
import type { TableStageProps } from "./three/TableStage";

const load = () => import("./three/TableStage");
const TableStage = dynamic(load, { ssr: false });

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};

function useAfterLoadIdle(enabled: boolean, timeout = 1200): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled || open) return;
    const w = window as IdleWindow;
    let idle = 0;
    let timer = 0;
    const go = () => {
      void load();
      startTransition(() => setOpen(true));
    };
    const schedule = () => {
      if (w.requestIdleCallback) idle = w.requestIdleCallback(go, { timeout });
      else timer = window.setTimeout(go, 300);
    };
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => {
      window.removeEventListener("load", schedule);
      if (idle) w.cancelIdleCallback?.(idle);
      if (timer) clearTimeout(timer);
    };
  }, [enabled, open, timeout]);
  return open;
}

export function TableLazy(props: TableStageProps & { enabled: boolean }) {
  const { enabled, ...rest } = props;
  const open = useAfterLoadIdle(enabled);
  if (!enabled || !open) return null;
  return <TableStage {...rest} />;
}
