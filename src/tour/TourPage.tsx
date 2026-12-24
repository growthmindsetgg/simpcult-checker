"use client";
/**
 * /tour: the casino as rooms to walk through, and under them the same things as a plain page. The
 * list is always there (in the server's HTML too), so without WebGL, with 3D switched off, or if the
 * graphics chip gives up halfway, nothing is out of reach.
 */
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { type RefObject, useEffect, useRef, useState } from "react";
import { type Tier, useReducedMotion, useTier } from "@/casino/quality";
import { Cards } from "./Cards";
import { Everything } from "./Everything";
import { type Feed, useFeed } from "./feed";
import { Hud, step } from "./Hud";
import { loadScene } from "./load";
import { STOPS } from "./plan";
import { goTo, tour, useTour } from "./store";
import s from "./tour.module.css";
import { type Hours, useHours } from "./useHours";

const Scene = dynamic(loadScene, { ssr: false });
/** the site's bar over the top of the picture */
const BAR = 64;

const asked = () => STOPS.find((q) => q.id === new URLSearchParams(window.location.search).get("at"))?.id;

/** true while a fair part of it is on screen and the tab is in front */
function useInView(ref: RefObject<HTMLElement | null>) {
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

export function TourPage() {
  const tier = useTier();
  const feed = useFeed();
  const hours = useHours();
  const [lost, setLost] = useState(false);
  const flat = lost || tier?.quality === "low";
  // /tour?at=museum starts at that stop (the home page links to a few of them)
  useEffect(() => {
    const at = asked();
    if (at) goTo(at);
    return () => tour.reset();
  }, []);
  // and without the rooms, at the same part of the list
  const listOnly = tier?.quality === "low";
  useEffect(() => {
    const at = listOnly && asked();
    if (at) document.querySelector(`[data-stop="${at}"]`)?.scrollIntoView();
  }, [listOnly]);
  return (
    <div className={s.tour}>
      {!flat && <Rooms tier={tier} feed={feed} hours={hours} onLost={() => setLost(true)} />}
      <Everything feed={feed} hours={hours} flat={flat} lost={lost} />
      <Cards feed={feed} />
    </div>
  );
}

function Rooms({ tier, feed, hours, onLost }: { tier: Tier | null; feed: Feed; hours: Hours | null; onLost: () => void }) {
  const router = useRouter();
  const still = useReducedMotion();
  const wrap = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLDivElement>(null);
  const you = useRef<HTMLSpanElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const ready = useTour((t) => t.ready);
  const covered = useTour((t) => t.open !== null);
  const seen = useInView(wrap);
  // the card's height decides where the picture's middle is
  const [bottom, setBottom] = useState(150);
  useEffect(() => {
    const el = card.current;
    const box = wrap.current;
    if (!el || !box) return;
    const ro = new ResizeObserver(() => setBottom(Math.max(0, Math.round(box.getBoundingClientRect().bottom - el.getBoundingClientRect().top))));
    ro.observe(el);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const on = document.activeElement;
      // only while the room has the page's attention: the radio, the menu and dialogs keep their own keys
      if (!seen || tour.get().open || !(on === document.body || wrap.current?.contains(on))) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      if (e.key === "Escape") router.push("/");
      else if (e.key === "n" || e.key === "N") step(1);
      else if (e.key === "p" || e.key === "P") step(-1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [seen, router]);

  return (
    <section className={s.rooms} ref={wrap} aria-labelledby="tour-title" data-ready={ready}>
      <h1 id="tour-title" className="sr-only">
        Walk the casino
      </h1>
      <div
        ref={stage}
        className={s.stage}
        tabIndex={0}
        role="group"
        aria-label="The casino in 3D. Arrow keys walk and turn, N and P go to the next and previous stop. Everything in the room is also in the list under it."
      >
        {tier && tier.quality !== "low" && hours && (
          <Scene
            quality={tier.quality}
            mobile={tier.mobile}
            lean={tier.lean}
            still={still}
            mode={hours.mode}
            running={seen && !(covered && tier.mobile)}
            top={BAR}
            bottom={bottom}
            slides={feed.slides}
            stage={stage}
            tag={tag}
            you={you}
            onLeave={() => router.push("/")}
            onLost={onLost}
          />
        )}
        <div className={s.tag} ref={tag} data-on="false" aria-hidden>
          <b />
          <span />
        </div>
      </div>
      <div className={s.curtain} aria-hidden={ready}>
        <p>Opening the doors</p>
      </div>
      <div className={s.shade} aria-hidden />
      <Hud cardRef={card} you={you} hours={hours} />
    </section>
  );
}
