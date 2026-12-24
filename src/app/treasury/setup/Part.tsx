import type { ReactNode } from "react";

/** one numbered thing to do inside a step */
export function Part({ n, text, done, off, children }: { n: number; text: string; done?: boolean; off?: boolean; children?: ReactNode }) {
  return (
    <li className={off ? "text-mute" : ""}>
      <span className="num">{n}.</span> {text} {done && <span className="text-ok">Done.</span>}
      {!done && !off && children && <div className="mt-2">{children}</div>}
    </li>
  );
}
