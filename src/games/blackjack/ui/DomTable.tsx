"use client";
/**
 * The table in plain DOM: the first paint (server-rendered felt, so the page
 * has its largest paint before any script), the whole game where WebGL isn't
 * available or 3D is switched off, and the poster the 3D canvas fades in over.
 * It draws the same timed scene as the 3D table (scene.ts).
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useReducedMotion } from "@/casino/quality";
import { chipsFor, getScene, subscribeScene, T, emptyScene, type SceneCard, type SceneStack, type TableScene } from "./scene";
import { MONAD_GLYPH_BOX, MONAD_GLYPH_PATH } from "@/lib/brand/marks";
import { getBetPreview, subscribeBetPreview } from "./preview";
import styles from "./blackjack.module.css";

const SUIT_GLYPH: Record<string, string> = { S: "♠", H: "♥", D: "♦", C: "♣" };
const RANK_LABEL: Record<string, string> = { T: "10", J: "J", Q: "Q", K: "K", A: "A" };
export const CHIP_COLOR: Record<number, string> = { 10: "#efe6f7", 50: "#6e54ff", 100: "#d81f7f", 500: "#22122e", 1000: "#c8962e" };

/** felt positions, % of the felt box */
const SHOE = { x: 88, y: 15 };
const DISCARD = { x: 10, y: 14 };
const handX = (hand: number, hands: number) => (hands === 1 ? 50 : hand === 0 ? 34 : 66);

function cardPos(c: SceneCard, hands: number): { left: string; top: string } {
  if (c.owner === "dealer") return { left: `calc(50% + ${c.index - 0.5} * var(--gap))`, top: "var(--dealer-y)" };
  const x = handX(c.owner, hands);
  // each later card leaves the one under it its corner: the rank and the suit stay in view
  return { left: `calc(${x}% + ${c.index} * var(--fan))`, top: `calc(var(--hand-y) - ${c.index * 2}cqi)` };
}

function stackPos(s: SceneStack, hands: number, now: number) {
  const x = handX(s.hand, hands) + (s.kind === "double" ? 7.5 : s.kind === "pay" ? -7.5 : 0);
  if (s.leaveAt !== null && now >= s.leaveAt) {
    return s.leaveTo === "dealer" ? { left: "50%", top: "-2%", opacity: 0 } : { left: `${x}%`, top: "118%", opacity: 0 };
  }
  return { left: `${x}%`, top: "var(--spot-y)", opacity: 1 };
}

/** a card or a chip still lands where it belongs if the browser refuses the animation */
function glide(node: HTMLElement, frames: Keyframe[], opts: KeyframeAnimationOptions): () => void {
  try {
    const a = node.animate(frames, opts);
    return () => a.cancel();
  } catch {
    return () => {};
  }
}

const useScene = () => useSyncExternalStore(subscribeScene, getScene, emptyScene);

/**
 * The scene's clock as state: "now" at the last render, refreshed whenever the scene changes and at
 * its next timed event (a flip, chips leaving, results), so renders stay pure.
 */
function useSceneClock(scene: TableScene): number {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const t = performance.now();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the clock follows the scene
    setNow(t);
    const times: number[] = [];
    for (const c of scene.cards) if (c.flipAt !== null) times.push(c.flipAt);
    for (const s of scene.stacks) if (s.leaveAt !== null) times.push(s.leaveAt);
    if (scene.outcomeAt !== null) times.push(scene.outcomeAt);
    if (scene.discard) times.push(scene.discard.at + T.sweep + 60);
    const future = times.filter((x) => x > t).sort((a, b) => a - b);
    const ids = future.map((x) => setTimeout(() => setNow(performance.now()), x - t + 5));
    return () => ids.forEach(clearTimeout);
  }, [scene]);
  return now;
}

export function DomTable({ covered = false }: { covered?: boolean }) {
  const scene = useScene();
  const now = useSceneClock(scene);
  const reduced = useReducedMotion();
  // the bet you're about to make, standing ready between hands
  const ready = useSyncExternalStore(subscribeBetPreview, getBetPreview, () => null);
  const glow = (hand: number) => (scene.outcomeAt !== null && now >= scene.outcomeAt ? (scene.outcomes[hand] ?? undefined) : undefined);
  const discarding = scene.discard && now < scene.discard.at + T.sweep + 60 ? scene.discard : null;

  return (
    <div className={styles.domTable} data-covered={covered || undefined} aria-hidden={covered || undefined}>
      <div className={styles.felt} data-testid="bj-dom-table">
        <Weave />
        <span className={styles.mon} data-mon="chog" aria-hidden />
        <span className={styles.mon} data-mon="moyaki" aria-hidden />
        <FeltPrint />
        <div className={styles.tray} aria-hidden>
          {[1000, 500, 100, 50, 10].map((d) => (
            <i key={d} style={{ color: CHIP_COLOR[d] }} />
          ))}
        </div>
        <div className={styles.shoe} aria-hidden />
        {Array.from({ length: scene.hands }, (_, i) => (
          <span key={i} className={styles.spot} style={{ left: `${handX(i, scene.hands)}%`, top: "var(--spot-y)" }} data-glow={glow(i)} aria-hidden />
        ))}
        {ready !== null && scene.stacks.length === 0 && (
          <div className={styles.chips} style={{ left: "50%", top: "var(--spot-y)" }} aria-hidden>
            <Chips amount={ready} />
          </div>
        )}
        {scene.stacks.map((s) => (
          <Stack key={s.key} stack={s} hands={scene.hands} now={now} reduced={reduced} />
        ))}
        {discarding?.cards.map((c) => (
          <Card key={`x${c.key}`} card={c} hands={scene.hands} now={now} discardAt={discarding.at} reduced={reduced} />
        ))}
        {scene.cards.map((c) => (
          <Card key={c.key} card={c} hands={scene.hands} now={now} reduced={reduced} />
        ))}
      </div>
    </div>
  );
}

const GLYPH = MONAD_GLYPH_BOX.join(" ");
/** the cloth's quiet all-over: Monad's logomark, a half-drop repeat at one size on every screen */
function Weave() {
  return (
    <svg className={styles.weave} aria-hidden>
      <defs>
        <pattern id="bj-weave" width="60" height="60" patternUnits="userSpaceOnUse">
          {[
            [8, 8],
            [38, 38],
          ].map(([x, y]) => (
            <svg key={x} x={x} y={y} width="14" height="14" viewBox={GLYPH}>
              <path d={MONAD_GLYPH_PATH} fill="#a493ff" fillRule="evenodd" />
            </svg>
          ))}
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#bj-weave)" />
    </svg>
  );
}

/** the felt's printing: the 3:2 arc, the dealer's rule, the table name */
function FeltPrint() {
  return (
    <svg className={styles.feltPrint} viewBox="0 0 1000 530" preserveAspectRatio="none" aria-hidden>
      <defs>
        <path id="bj-arc" d="M 170 250 Q 500 470 830 250" />
        <path id="bj-arc2" d="M 230 300 Q 500 500 770 300" />
      </defs>
      <text fontSize="34" fontWeight="600" letterSpacing="6" textAnchor="middle">
        <textPath href="#bj-arc" startOffset="50%">
          BLACKJACK PAYS 3 TO 2
        </textPath>
      </text>
      <text fontSize="17" fontStyle="italic" letterSpacing="2" textAnchor="middle" opacity="0.85">
        <textPath href="#bj-arc2" startOffset="50%">
          Dealer must draw to 16 and stand on all 17s
        </textPath>
      </text>
    </svg>
  );
}

function Card({ card, hands, now, discardAt, reduced }: { card: SceneCard; hands: number; now: number; discardAt?: number; reduced: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const pos = cardPos(card, hands);
  const down = card.code === null || (card.flipAt !== null && now < card.flipAt);

  // the deal: from the shoe, face down, turning as it lands
  useLayoutEffect(() => {
    const node = el.current;
    if (!node?.animate || reduced || discardAt !== undefined) return;
    const delay = card.at - performance.now();
    if (delay < -T.flight) return;
    return glide(
      node,
      [
        { left: `${SHOE.x}%`, top: `${SHOE.y}%`, transform: "rotateY(180deg) rotate(-24deg) scale(0.92)", opacity: 0, offset: 0 },
        { opacity: 1, offset: 0.12 },
        { left: pos.left, top: pos.top, transform: card.code === null ? "rotateY(180deg)" : "rotateY(0deg)", opacity: 1 },
      ],
      { duration: T.flight, delay: Math.max(0, delay), easing: "cubic-bezier(0.2, 0.8, 0.25, 1.05)", fill: "backwards" },
    );
    // the deal animates once per card
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // to the discard holder
  useLayoutEffect(() => {
    const node = el.current;
    if (!node?.animate || discardAt === undefined) return;
    return glide(node, [{}, { left: `${DISCARD.x}%`, top: `${DISCARD.y}%`, transform: "rotateY(180deg) rotate(18deg)", opacity: 0 }], {
      duration: reduced ? 1 : T.sweep,
      easing: "cubic-bezier(0.4, 0, 0.6, 1)",
      fill: "forwards",
    });
  }, [discardAt, reduced]);

  const style: CSSProperties = { ...pos, transform: down ? "rotateY(180deg)" : "rotateY(0deg)", zIndex: card.owner === "dealer" ? card.index + 1 : 10 + card.index };
  return (
    <div ref={el} className={styles.card} style={style} data-sideways={card.sideways || undefined}>
      <CardFace code={card.code} />
      <div className={styles.back}>
        <svg viewBox={GLYPH} aria-hidden>
          <path d={MONAD_GLYPH_PATH} fill="#efe9ff" fillRule="evenodd" />
        </svg>
      </div>
    </div>
  );
}

function CardFace({ code }: { code: string | null }) {
  if (!code) return <div className={styles.face} />;
  const r = code[0];
  const s = code[1];
  const rank = RANK_LABEL[r] ?? r;
  const glyph = SUIT_GLYPH[s];
  const red = s === "H" || s === "D";
  const court = r === "J" || r === "Q" || r === "K";
  return (
    <div className={styles.face} data-red={red || undefined} role="img" aria-label={`${rank} of ${{ S: "spades", H: "hearts", D: "diamonds", C: "clubs" }[s]}`}>
      <span className={styles.idx}>
        {rank}
        <small>{glyph}</small>
      </span>
      <span className={styles.pip} data-court={court ? r : undefined}>
        {court ? null : glyph}
      </span>
    </div>
  );
}

function Stack({ stack, hands, now, reduced }: { stack: SceneStack; hands: number; now: number; reduced: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node?.animate || reduced) return;
    const delay = stack.at - performance.now();
    if (delay < -T.chipFlight) return;
    const from = stack.kind === "pay" ? { left: "50%", top: "2%" } : { left: "50%", top: "118%" };
    return glide(node, [{ ...from, opacity: 0 }, { opacity: 1, offset: 0.2 }, {}], {
      duration: T.chipFlight,
      delay: Math.max(0, delay),
      easing: "cubic-bezier(0.2, 0.8, 0.3, 1.1)",
      fill: "backwards",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div ref={el} className={styles.chips} style={stackPos(stack, hands, now)} aria-hidden>
      <Chips amount={stack.amount} />
    </div>
  );
}

function Chips({ amount }: { amount: number }) {
  return chipsFor(amount).map((d, i) => <i key={i} className={styles.chip} style={{ color: CHIP_COLOR[d], bottom: `${i * 0.7}cqi` }} />);
}
