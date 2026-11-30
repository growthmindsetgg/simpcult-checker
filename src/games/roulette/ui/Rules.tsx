"use client";

import { MAX_TOTAL, MIN_BET, TARGET_RTP } from "../config";
import styles from "./roulette.module.css";

const ROWS: [string, string, string][] = [
  ["Straight", "one number", "35 to 1"],
  ["Split", "two touching numbers", "17 to 1"],
  ["Street", "a row of three (or 0-1-2, 0-2-3)", "11 to 1"],
  ["Corner", "four in a square (or 0-1-2-3)", "8 to 1"],
  ["Six line", "two rows of three", "5 to 1"],
  ["Dozen", "1–12, 13–24 or 25–36", "2 to 1"],
  ["Column", "a 2-to-1 column of twelve", "2 to 1"],
  ["Red or black", "eighteen numbers", "1 to 1"],
  ["Odd or even", "eighteen numbers", "1 to 1"],
  ["1–18 or 19–36", "eighteen numbers", "1 to 1"],
];

export function Rules() {
  return (
    <div className={styles.payCard}>
      <div className={styles.payHead}>
        <span className={styles.payKicker}>Single zero</span>
        <span className={styles.payBet}>
          {MIN_BET}+ a spot · {MAX_TOTAL.toLocaleString("en-US")} a spin
        </span>
      </div>
      <p className={styles.payIntro}>
        One zero, 37 numbers. Tap a number for a straight bet, the line between two for a split, a corner where four
        meet, the outer edge of a row for a street or two rows. On a phone, hold a number to see every bet on it. Zero loses every outside bet.
      </p>
      <dl className={styles.payList}>
        {ROWS.map(([name, what, pays]) => (
          <div key={name} className={styles.payRow}>
            <dt className={styles.payLabel}>
              {name}
              <small>{what}</small>
            </dt>
            <dd className={styles.payAmt}>{pays}</dd>
          </div>
        ))}
      </dl>
      <p className={styles.payFoot}>
        Every bet returns {(TARGET_RTP * 100).toFixed(2)}% over time: the house keeps 2.70%, the zero’s share. A win
        pays your chips back plus the odds. Points only; nothing here is worth money.
      </p>
    </div>
  );
}
