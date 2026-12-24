import { type RefObject, useEffect, useState } from "react";

/** true while a fair part of it is on screen and the tab is in front */
export function useInView(ref: RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let seen = false;
    const say = () => setOn(seen && !document.hidden);
    const io = new IntersectionObserver(
      (es) => {
        seen = es[es.length - 1].intersectionRatio >= 0.2;
        say();
      },
      { threshold: [0, 0.2, 0.5] },
    );
    if (ref.current) io.observe(ref.current);
    document.addEventListener("visibilitychange", say);
    return () => {
      io.disconnect();
      document.removeEventListener("visibilitychange", say);
    };
  }, [ref]);
  return on;
}
