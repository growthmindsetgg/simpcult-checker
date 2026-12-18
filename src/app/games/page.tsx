import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { GAMES, type GameEntry } from "@/games/registry";
import { TiltCard } from "./TiltCard";
import { LiveBanner } from "@/games/arena/ui/LiveBanner";
import styles from "./hub.module.css";

export const metadata: Metadata = {
  title: "games",
  description: "solo games (the simp machine, roulette, 21) any time, and live games (chog fight, the molandak derby, moncock fight) with everyone watching, each with a round every 5 minutes. SIMP Points only.",
};

const fmt = (n: number) => n.toLocaleString("en-US");
/** registry copy is written lowercase; the hub sets it in sentence case */
const sentence = (t: string) => t.replace(/(^|[.!?]\s+)([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());

/** each table's neon and the room it stands in */
const LOOK: Record<string, { room: "floor" | "arena"; neon: string; kind: string }> = {
  slot: { room: "floor", neon: "#ff3fae", kind: "slot" },
  roulette: { room: "floor", neon: "#ffb547", kind: "wheel" },
  blackjack: { room: "floor", neon: "#85e6ff", kind: "cards" },
  "chog-fight": { room: "arena", neon: "#b892ff", kind: "live" },
  "moncock-fight": { room: "arena", neon: "#ff8a4c", kind: "live" },
  "molandak-race": { room: "arena", neon: "#7ff0b8", kind: "live" },
};

const ROOMS = [
  { id: "floor", sign: "Solo games", line: "Just you and the house, any time: one lever, one wheel, one shoe." },
  { id: "arena", sign: "Live games", line: "Each runs a round every 5 minutes, staggered: one is on while the other two take bets. Watch together, bet before the bell." },
] as const;

function Cabinet({ g }: { g: GameEntry }) {
  const look = LOOK[g.id] ?? { room: "floor", neon: "#ff3fae", kind: "game" };
  const no = String(GAMES.indexOf(g) + 1).padStart(2, "0");
  return (
    <TiltCard href={g.route} className={styles.cabinet} style={{ "--neon": look.neon } as CSSProperties} label={look.room === "arena" ? `Watch and bet on ${g.name}, live` : `Play ${g.name}`}>
      <span className={styles.bulbs} aria-hidden />
      <span className={styles.art} aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element -- a still of the game's own 3D room, pre-encoded */}
        <img src={`/games/${g.id}/stage.webp`} alt="" width={1280} height={800} loading={look.room === "floor" ? "eager" : "lazy"} decoding="async" />
      </span>
      <span className={styles.gloss} aria-hidden />
      <span className={styles.plate}>
        <span className={styles.meta}>
          <span className={styles.no}>Table {no}</span>
          <span className={styles.chip}>3D</span>
          <span className={styles.chip}>{look.kind}</span>
        </span>
        <span className={styles.name}>{g.name}</span>
        <span className={styles.tagline}>{sentence(g.tagline)}</span>
        <span className={styles.foot}>
          <span className={styles.stakes}>{`${fmt(g.minBet)}–${fmt(g.maxBet)} pts a ${g.playUnit ?? "play"}`}</span>
          <span className={styles.play}>
            {look.room === "arena" ? "Watch & bet" : "Play"} <span aria-hidden>→</span>
          </span>
        </span>
      </span>
    </TiltCard>
  );
}

export default function GamesHub() {
  const live = GAMES.filter((g) => g.status === "live");
  const soon = GAMES.filter((g) => g.status === "soon");
  return (
    <section className={styles.hub}>
      <header className={styles.head}>
        <p className={styles.kicker}>the back room · {live.length} tables lit</p>
        <h1 className={`t-h1 ${styles.title}`}>
          Pick your <span className={styles.neonWord}>table</span>
        </h1>
        <p className={styles.lead}>Your SIMP Points, put to work. Every game is settled on the server, and every result can be checked.</p>
      </header>

      <LiveBanner />

      {ROOMS.map((room) => {
        const tables = live.filter((g) => (LOOK[g.id]?.room ?? "floor") === room.id);
        if (tables.length === 0) return null;
        return (
          <section key={room.id} className={styles.room} aria-labelledby={`room-${room.id}`}>
            <div className={styles.roomHead}>
              <h2 id={`room-${room.id}`} className={styles.sign}>
                {room.sign}
              </h2>
              <p className={styles.roomLine}>{room.line}</p>
            </div>
            <div className={styles.row}>
              {tables.map((g) => (
                <Cabinet key={g.id} g={g} />
              ))}
            </div>
          </section>
        );
      })}

      {soon.length > 0 && (
        <div className={styles.slips}>
          {soon.map((g) => (
            <div key={g.id} className={styles.slip}>
              <span className={styles.stamp}>Reserved</span>
              <h2 className={styles.slipName}>{g.name}</h2>
              <p className={styles.slipText}>{sentence(g.tagline)}</p>
            </div>
          ))}
        </div>
      )}
      <p className={styles.house}>House rules: points only. The machine keeps a small edge, and tells you exactly how small.</p>
    </section>
  );
}
