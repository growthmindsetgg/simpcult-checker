"use client";
/**
 * The picture on the home page's first screen: the still (its children, in the server's HTML), and
 * over it Keone's live scene, exactly as before. A drag on it turns the view: the 3D room is fetched
 * then and not earlier, and comes in where the old scene stood (visit.ts has the steps).
 *
 * One WebGL canvas at a time: the old scene's last frame is kept as a plain picture, the scene goes,
 * and the room is made behind that picture; on the way back the same thing the other way round.
 */
import { type ComponentType, type PointerEvent, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { CasinoLazy } from "@/casino/CasinoLazy";
import { INTRO_SEEN_KEY } from "@/casino/contract";
import { type Tier, useReducedMotion, useTier } from "@/casino/quality";
import { type Drag, STICKS, grab, pull, rest, sideways, slot, span } from "@/tour/orbit";
import type { RoomProps } from "./HeroRoom";
import { still } from "./freeze";
import s from "./visit.module.css";
import { busy, hand, loadRoom, room, tooWeak, useRoom } from "./visit";

/** a scene that was taken off the page gives its graphics memory back half a second later (react-three-fiber) */
const FREED = 520;
/** the room's fade out, and the old scene's fade in (casino/scene/stage.module.css) */
const FADE = 560;
const RAISED = 520;
/** how far the old picture gives with the hand while the room is on its way (css pixels) */
const GIVE = 26;

export function HeroStage({ className, canvas, children }: { className: string; canvas: string; children: ReactNode }) {
  const tier = useTier();
  const reduced = useReducedMotion();
  const phase = useRoom((r) => r.phase);
  const lost = useRoom((r) => r.lost);
  const failed = useRoom((r) => r.failed);
  const box = useRef<HTMLDivElement>(null);
  const [Room, setRoom] = useState<ComponentType<RoomProps> | null>(null);
  /** the old scene's last frame, for as long as it stands in for it */
  const [kept, setKept] = useState<HTMLElement | null>(null);
  const [waiting, setWaiting] = useState(false);

  const able = tier !== null && tier.quality !== "low" && !lost && !tooWeak(tier);

  /* ── the hand ── */
  const drag = useRef<{ id: number; x0: number; y0: number; from: number; on: Drag | null } | null>(null);
  /** the old picture leans with the hand, or springs back */
  const give = useCallback(
    (u: number, held: boolean) => {
      const el = box.current;
      if (!el || reduced) return;
      const x = -GIVE * Math.tanh(u * 1.2);
      el.dataset.pull = held ? "held" : "free";
      el.style.setProperty("--pull", `${x.toFixed(2)}px`);
      el.style.setProperty("--zoom", String(1 + (2.2 * Math.abs(x)) / (el.clientWidth || 1)));
    },
    [reduced],
  );
  const calm = useCallback(() => {
    const el = box.current;
    if (el?.dataset.pull !== "free" || el.style.getPropertyValue("--pull") !== "0.00px") return;
    delete el.dataset.pull;
    el.style.removeProperty("--pull");
    el.style.removeProperty("--zoom");
  }, []);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!able || !e.isPrimary || e.button !== 0 || drag.current || busy()) return;
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, from: Math.round(hand.u), on: null };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = box.current;
    if (!d || !el || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.on) {
      const go = e.pointerType === "mouse" ? Math.hypot(dx, dy) > 4 || null : sideways(dx, dy);
      if (go === false) drag.current = null;
      if (!go) return;
      el.setPointerCapture(e.pointerId);
      el.dataset.held = "";
      // the first one asks for the room's code
      loadRoom().catch(() => {});
      hand.held = true;
      d.on = grab(room.get().phase === "live" && !hand.trip ? hand.now : hand.u, e.clientX, e.timeStamp);
    } else d.on = pull(d.on, e.clientX, e.timeStamp, span(el.clientWidth));
    hand.u = d.on.u;
    hand.x = dx / (el.clientWidth * 0.3);
    hand.y = dy / (el.clientHeight * 0.35);
    if (room.get().phase === "live") return;
    give(hand.u, true);
    if (Math.abs(hand.u) >= STICKS) room.open();
  };
  const onEnd = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.on) return;
    if (box.current) delete box.current.dataset.held;
    hand.held = false;
    hand.x = hand.y = 0;
    hand.u = e.type === "pointercancel" ? d.from : rest(d.on, e.timeStamp, d.from);
    const now = room.get().phase;
    if (now === "live") {
      // no glide home with reduced motion: straight back
      if (reduced && slot(hand.u) === 0) room.leave();
      return;
    }
    give(0, false);
    if (hand.u === 0) room.leave();
    else if (now === "old") room.open();
  };

  /* ── the steps ── */
  useEffect(() => {
    if (phase !== "coming") return;
    let gone = false;
    const say = window.setTimeout(() => setWaiting(true), 400);
    void (async () => {
      const made = await loadRoom().catch(() => null);
      if (gone) return;
      if (!made) {
        room.leave();
        room.set({ failed: true });
        return;
      }
      setRoom(() => made.HeroRoom);
      const old = box.current?.querySelector<HTMLElement>("[data-old] [data-mode][data-ready]");
      const picture = old ? await still(old) : null;
      if (gone) return;
      // on the page before the old scene goes, not a moment later
      if (picture) flushSync(() => setKept(picture));
      try {
        // coming back, the old scene is simply there again: no second opening
        sessionStorage.setItem(INTRO_SEEN_KEY, "1");
      } catch {}
      room.set({ phase: "making" });
    })();
    return () => {
      gone = true;
      clearTimeout(say);
      setWaiting(false);
    };
  }, [phase]);

  /** the room may take the graphics chip once the old scene has let go of it */
  const [free, setFree] = useState(false);
  useEffect(() => {
    if (phase === "making") {
      const t = window.setTimeout(() => setFree(true), FREED);
      const say = window.setTimeout(() => setWaiting(true), 250);
      return () => {
        clearTimeout(t);
        clearTimeout(say);
        setWaiting(false);
      };
    }
    if (phase === "live") {
      give(0, false);
      return;
    }
    if (phase === "closing") {
      const t = window.setTimeout(() => room.set({ phase: "cleared" }), FADE);
      return () => clearTimeout(t);
    }
    if (phase === "cleared") {
      const t = window.setTimeout(() => {
        setFree(false);
        hand.now = 0;
        hand.trip = false;
        room.set({ phase: "old" });
      }, FREED);
      return () => clearTimeout(t);
    }
  }, [phase, give]);

  // the kept picture goes when the old scene is up again (or when there is none, in 2D)
  const flat = tier === null || tier.quality === "low";
  useEffect(() => {
    const el = box.current;
    if (phase !== "old" || !kept || !el) return;
    let t = 0;
    const look = () => {
      if (t || !(flat || el.querySelector("[data-old] [data-mode][data-ready]"))) return;
      t = window.setTimeout(() => setKept(null), RAISED);
    };
    const eye = new MutationObserver(look);
    eye.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-ready"] });
    look();
    return () => {
      eye.disconnect();
      clearTimeout(t);
    };
  }, [phase, kept, flat]);
  // and it only fits the window it was taken in
  useEffect(() => {
    const el = box.current;
    if (!kept || !el) return;
    const [w, h] = [el.clientWidth, el.clientHeight];
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - w) > 1 || Math.abs(el.clientHeight - h) > 1) setKept(null);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [kept]);

  useEffect(() => {
    if (phase === "old") return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || busy()) return;
      room.leave();
      give(0, false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [phase, give]);
  // leaving the page forgets the room
  useEffect(
    () => () => {
      room.leave();
      room.set({ phase: "old", at: 0, failed: false });
      Object.assign(hand, { now: 0, trip: false, x: 0, y: 0, covered: false });
    },
    [],
  );
  useEffect(() => {
    if (!failed) return;
    const t = window.setTimeout(() => room.set({ failed: false }), 6000);
    return () => clearTimeout(t);
  }, [failed]);

  const upright = phase === "old" || phase === "coming";
  const shown = Room && free && (phase === "making" || phase === "live" || phase === "closing");
  return (
    <div
      ref={box}
      className={able ? `${className} ${s.turns}` : className}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onEnd}
      onPointerCancel={onEnd}
      onTransitionEnd={calm}
      onDragStart={(e) => e.preventDefault()}
    >
      {children}
      {upright && (
        <div data-old className={s.old}>
          <CasinoLazy mode="hero" fallback={null} className={canvas} />
        </div>
      )}
      {kept && <Kept picture={kept} />}
      {shown && <Room tier={tier as Tier} reduced={reduced} />}
      {(waiting || failed) && <Note text={failed ? "The 3D room did not load. Please try again." : "Opening the room"} />}
    </div>
  );
}

function Kept({ picture }: { picture: HTMLElement }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => box.current?.replaceChildren(picture), [picture]);
  return <div className={s.kept} aria-hidden ref={box} />;
}

/** over the words and everything, so not in the picture itself */
function Note({ text }: { text: string }) {
  const hero = document.getElementById("hero-title")?.closest("section");
  return hero
    ? createPortal(
        <div className={`shell ${s.top}`}>
          <p className={s.note} role="status">
            {text}
          </p>
        </div>,
        hero,
      )
    : null;
}
