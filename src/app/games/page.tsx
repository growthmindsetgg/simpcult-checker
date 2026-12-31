import Link from "next/link";
import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { GAMES, type GameEntry } from "@/games/registry";
import { GUEST_TRIAL } from "@/games/shared/guest";
import { TiltCard } from "./TiltCard";
import { LiveBanner } from "@/games/arena/ui/LiveBanner";
import styles from "./hub.module.css";

export const metadata: Metadata = {
  title: "Games",
  description: "Play the Simp Machine, roulette and 21 at any time, or bet on Chog Fight, Moncock Fight and the Molandak Derby live, with a round every few minutes. SIMP Points only.",
};

const fmt = (n: number) => n.toLocaleString("en-US");

/** each table's neon and the room it stands in */
const LOOK: Record<string, { room: "floor" | "arena"; neon: string; kind: string }> = {
  slot: { room: "floor", neon: "#ff3fae", kind: "Slot" },
  roulette: { room: "floor", neon: "#ffb547", kind: "Wheel" },
  blackjack: { room: "floor", neon: "#85e6ff", kind: "Cards" },
  "chog-fight": { room: "arena", neon: "#b892ff", kind: "Live" },
  "moncock-fight": { room: "arena", neon: "#ff8a4c", kind: "Live" },
  "molandak-race": { room: "arena", neon: "#7ff0b8", kind: "Live" },
};

const ROOMS = [
  { id: "floor", sign: "Solo games", line: "Just you and the house, any time." },
  { id: "arena", sign: "Live games", line: "A round every few minutes. Bet before the bell, watch together." },
] as const;

function Cabinet({ g }: { g: GameEntry }) {
  const look = LOOK[g.id] ?? { room: "floor", neon: "#ff3fae", kind: "Game" };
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
          <span className={styles.chip}>{look.kind}</span>
          <span className={styles.chip}>3D</span>
          {look.room === "floor" && GUEST_TRIAL.enabled && <span className={styles.chip}>{GUEST_TRIAL.rounds} free tries</span>}
        </span>
        <span className={styles.name}>{g.name}</span>
        <span className={styles.tagline}>{g.tagline}</span>
        <span className={styles.foot}>
          <span className={styles.stakes}>{`${fmt(g.minBet)}–${fmt(g.maxBet)} points a ${g.playUnit ?? "play"}`}</span>
          <span className={styles.play}>
            {look.room === "arena" ? "Watch and bet" : "Play"}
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
        <p className={styles.kicker}>{live.length} tables open</p>
        <h1 className={`t-h1 ${styles.title}`}>
          Pick your <span className={styles.neonWord}>table</span>
        </h1>
        <p className={styles.lead}>
          Put your SIMP Points to work. Every result can be checked.
          {GUEST_TRIAL.enabled && <span className={styles.tries}>New here? Every game has {GUEST_TRIAL.rounds} free tries, no sign-in.</span>}
        </p>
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
              <p className={styles.slipText}>{g.tagline}</p>
            </div>
          ))}
        </div>
      )}
      <p className={styles.house}>Points only, never money. <Link className="link" href="/stake">Earn without playing: how staking will work</Link></p>
    </section>
  );
}
