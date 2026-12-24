"use client";
/**
 * The casino behind the first screen, for whoever dragged the picture or picked "Simp": the tour's
 * rooms (tour/world/HomeScene.tsx), a way back, the row of names and the plate that says where you
 * are. All of it is a download of its own (HeroStage.tsx asks for it); the page opens without it.
 *
 * It comes in at the angle the old scene was seen from and only then starts to move, so the one
 * turns into the other. Back at the start and at rest, it makes room for the old scene again.
 */
import Link from "next/link";
import { Component, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Tier } from "@/casino/quality";
import { SIGHTS } from "@/tour/glide";
import { away, slot } from "@/tour/orbit";
import { useHours } from "@/tour/useHours";
import { useInView } from "@/tour/useInView";
import type { Glider } from "@/tour/world/Glider";
import HomeScene from "@/tour/world/HomeScene";
import { nextCopy } from "./freeze";
import s from "./visit.module.css";
import { busy, hand, room, useRoom } from "./visit";

/** seconds it stands still while it fades in */
const HOLD = 0.3;

/** a canvas that could not be made: back to the old scene, not a broken page */
class Safe extends Component<{ children: ReactNode; onLost: () => void }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  componentDidCatch() {
    this.props.onLost();
  }
  render() {
    return this.state.broken ? null : this.props.children;
  }
}

type Box = { left: number; right: number; top: number; bottom: number };

/** where the headline, the text and the buttons end on the right and begin at the top, in css pixels */
function wordsOf(copy: HTMLElement, section: HTMLElement) {
  const kids = [...copy.children].filter((k): k is HTMLElement => k instanceof HTMLElement && k.offsetWidth > 0);
  const from = section.getBoundingClientRect();
  // each of them is as wide as the column: what counts is how far the letters and buttons go
  const ends = kids.map((k) => {
    const r = document.createRange();
    r.selectNodeContents(k);
    return r.getBoundingClientRect().right - from.left;
  });
  return { right: Math.max(...ends), top: copy.offsetTop + Math.min(...kids.map((k) => k.offsetTop)) };
}

/** how much of the picture's edges the site's bar, the words and the row of names cover */
function coverOf(w: number, h: number, words: { top: number }): Box {
  if (w >= 900) return { left: w * 0.5, right: 0, top: 64, bottom: 132 };
  // on a phone the words are under the picture: count a good part of it as open anyway
  const top = 116;
  const bottom = Math.max(60, h - words.top - 12);
  const k = Math.min(1, (h * 0.56) / (top + bottom));
  return { left: 0, right: 0, top: top * k, bottom: bottom * k };
}

const onLost = () => {
  room.set({ lost: true });
  room.leave();
};
const onReady = () => {
  if (room.get().phase === "making") room.set({ phase: "live" });
};

export type RoomProps = { tier: Tier; reduced: boolean };

export function HeroRoom({ tier, reduced }: RoomProps) {
  const phase = useRoom((r) => r.phase);
  const at = useRoom((r) => r.at);
  const hours = useHours();
  const box = useRef<HTMLDivElement>(null);
  const seen = useInView(box);
  const [cover, setCover] = useState<Box | null>(null);
  const [hero, setHero] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const el = box.current;
    const section = el?.closest("section");
    const copy = section?.querySelector<HTMLElement>("h1")?.parentElement;
    if (!el || !section || !copy) return;
    const measure = () => {
      const words = wordsOf(copy, section);
      el.style.setProperty("--words", `${Math.round(words.right)}px`);
      el.style.setProperty("--words-top", `${Math.round(words.top)}px`);
      el.style.setProperty("--words-high", `${Math.round(section.clientHeight - words.top)}px`);
      setHero(section);
      const c = coverOf(section.clientWidth, section.clientHeight, words);
      setCover((was) => (was && (Object.keys(c) as (keyof Box)[]).every((k) => Math.abs(c[k] - was[k]) < 1) ? was : c));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(section);
    ro.observe(copy);
    return () => ro.disconnect();
  }, []);

  /** reduced motion: the picture there is now is laid over the canvas, the camera cuts under it, and it fades */
  const cutting = useRef(false);
  const cut = useCallback(() => {
    const el = box.current;
    const canvas = el?.querySelector("canvas");
    if (cutting.current || !el || !canvas) return;
    cutting.current = true;
    void nextCopy(canvas).then((c) => {
      cutting.current = false;
      hand.covered = true;
      if (!c) return;
      c.className = s.veil;
      el.append(c);
      c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450, delay: 90, easing: "ease", fill: "both" }).onfinish = () => c.remove();
    });
  }, []);

  const stood = useRef(0);
  const drive = useCallback(
    (g: Glider, dt: number) => {
      const phase = room.get().phase;
      const live = phase === "live";
      // on the way out it stays where it is
      if (phase === "closing") g.update(dt, 0, 0);
      else if (reduced) {
        const to = Math.round(hand.u);
        if (!hand.held && to !== g.u) {
          if (hand.covered || !live) g.jump(to);
          else cut();
        }
        hand.covered = hand.straight = false;
        g.update(dt, 0, 0);
      } else if (live) {
        stood.current += dt;
        if (stood.current > HOLD) {
          if (hand.straight) {
            hand.straight = false;
            g.go(hand.u);
          } else g.steer(hand.u, hand.held);
        }
        g.update(dt, hand.x, hand.y);
      } else g.update(dt, 0, 0);
      hand.now = g.u;
      hand.trip = g.tripping;
      if (!live) return;
      if (g.at !== room.get().at) room.set({ at: g.at });
      // round and back at his machine: his own scene takes over, while the last centimetres run out
      if (slot(hand.u) === 0 && !hand.held && !g.tripping && away(g.u) < 0.03) room.leave();
    },
    [reduced, cut],
  );

  return (
    <div className={s.room} ref={box} data-room data-live={phase === "live"} data-at={SIGHTS[at].id}>
      {hours && cover && (
        <Safe onLost={onLost}>
          <HomeScene
            quality={tier.quality === "high" ? "high" : "mid"}
            mobile={tier.mobile}
            still={reduced}
            mode={hours.mode}
            running={seen || phase === "making"}
            cover={cover}
            drive={drive}
            onReady={onReady}
            onLost={onLost}
          />
        </Safe>
      )}
      {hero && phase === "live" && createPortal(<Ways seen={seen} reduced={reduced} />, hero)}
    </div>
  );
}

/** the slot page's own 3D is a second download: fetched when somebody is about to go there */
const warm = (href: string) => {
  if (href === "/games/slot") void import("@/casino/scene/Stage").catch(() => {});
};

/** the way back, the plate and the row of names, over the picture */
function Ways({ seen, reduced }: { seen: boolean; reduced: boolean }) {
  const at = useRoom((r) => r.at);
  const row = useRef<HTMLUListElement>(null);
  const here = SIGHTS[at];

  // keep the present name in sight in a row that is wider than the screen (never scrolls the page)
  useEffect(() => {
    const show = (behavior: ScrollBehavior) => {
      const ul = row.current;
      const el = ul?.children[at] as HTMLElement | undefined;
      if (!ul || !el || ul.scrollWidth <= ul.clientWidth) return;
      ul.scrollTo({ left: el.offsetLeft - (ul.clientWidth - el.offsetWidth) / 2, behavior });
    };
    show(reduced ? "auto" : "smooth");
    const again = () => show("auto");
    window.addEventListener("resize", again);
    return () => window.removeEventListener("resize", again);
  }, [at, reduced]);

  // the arrow keys go to the next place, unless the focus is on something else that wants them
  useEffect(() => {
    if (!seen) return;
    const key = (e: KeyboardEvent) => {
      const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!by || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || busy()) return;
      const on = document.activeElement;
      const inRow = !!row.current?.contains(on);
      if (on && on !== document.body && !inRow && !on.closest("[data-ways]")) return;
      e.preventDefault();
      hand.straight = false;
      hand.u = Math.round(hand.u) + by;
      if (inRow) (row.current?.children[slot(hand.u)]?.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [seen]);

  return (
    <>
      <div className={`shell ${s.top}`} data-ways>
        <button
          type="button"
          className={s.back}
          onClick={() => {
            room.leave();
            document.querySelector<HTMLInputElement>("input[name=hero-mode][value=og]")?.focus({ preventScroll: true });
          }}
        >
          Back
        </button>
      </div>
      <div className={s.plateAt} aria-live="polite" data-ways>
        {at !== 0 && (
          <Link className={s.plate} data-plate href={here.href} prefetch={false} onPointerEnter={() => warm(here.href)}>
            <strong>{here.title}</strong>
            <span>{here.action}</span>
          </Link>
        )}
      </div>
      <nav className={s.places} aria-label="Places in the casino" data-ways>
        <ul ref={row}>
          {SIGHTS.map((p, i) => (
            <li key={p.id}>
              <button type="button" aria-current={at === i ? "location" : undefined} onClick={() => room.travel(i)}>
                {p.name}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
