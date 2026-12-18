"use client";
/**
 * "At the tables": the house bots playing the solo games, shown under each solo table so the room
 * never feels empty. Every play is a pure function of the clock (a new one every 6–18 s, the same
 * for every visitor), every row is tagged "bot", and bots never touch SIMP Points: nothing here
 * is sent to or read from the server.
 */
import { useEffect, useState } from "react";
import { hue, recent, type SoloGame } from "./plays";
import styles from "./bots.module.css";

export type { SoloGame };

export function TableBots({ game }: { game: SoloGame }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    void Promise.resolve().then(tick);
    const id = window.setInterval(tick, 2000);
    return () => window.clearInterval(id);
  }, []);
  if (!now) return null;
  const plays = recent(game, now, 5);
  return (
    <aside className={styles.feed} aria-label="House bots at the other tables">
      <h2 className={styles.head}>
        At the other tables <em className={styles.tag}>bots</em>
      </h2>
      <p className={styles.note}>House bots, so the room&apos;s never empty. They play pretend points: none of yours, and they don&apos;t change your odds.</p>
      <ul className={styles.list} aria-live="polite">
        {plays.map((p) => (
          <li key={`${p.at}-${p.bot.id}`} className={styles.row}>
            <span className={styles.avatar} style={{ background: `hsl(${hue(p.bot.id)} 70% 45%)` }} aria-hidden>
              {p.bot.name.slice(0, 2)}
            </span>
            <span className={styles.who}>
              <span>
                {p.bot.name} <em className={styles.tag}>bot</em>
              </span>
              <span className={styles.what}>
                {p.stake} pts · {p.text}
              </span>
            </span>
            <span className={p.net > 0 ? styles.up : p.net < 0 ? styles.down : styles.even}>{p.net > 0 ? `+${p.net}` : p.net === 0 ? "±0" : p.net}</span>
          </li>
        ))}
      </ul>
    </aside>
  );
}
