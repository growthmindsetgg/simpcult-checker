"use client";

import type { RecentSpin, SpinResponse } from "../types";
import styles from "./slot.module.css";

export type Verification = "none" | "checking" | "ok" | "fail";

type Props = {
  hash: string | null;
  clientSeed: string;
  seedValid: boolean;
  onSeedChange: (s: string) => void;
  onNewSeed: () => void;
  lastSpin: SpinResponse | null;
  verification: Verification;
  recent: RecentSpin[];
  disabled: boolean;
};

const fmt = (n: number) => n.toLocaleString("en-US");

export function Fairness({ hash, clientSeed, seedValid, onSeedChange, onNewSeed, lastSpin, verification, recent, disabled }: Props) {
  return (
    <div className={styles.fair}>
      <p className={styles.fairIntro}>
        Before you spin, the machine locks in a secret server seed and shows you its fingerprint (a SHA-256 hash). Your
        spin mixes that seed with a fresh seed from your browser, picked after the lock. Afterwards the secret is
        revealed, and your browser re-runs the spin to confirm nothing changed.
      </p>

      <div className={styles.kv}>
        <span className={styles.kvLabel}>Next spin is locked to</span>
        <span className={styles.hash}>{hash ?? "Preparing…"}</span>
      </div>

      <div className={styles.kv}>
        <label className={styles.kvLabel} htmlFor="slot-client-seed">
          Your seed for the next spin (new every spin, or type your own)
        </label>
        <div className={styles.seedRow}>
          <input
            id="slot-client-seed"
            className={styles.seedInput}
            value={clientSeed}
            onChange={(e) => onSeedChange(e.target.value.trim().slice(0, 64))}
            aria-invalid={!seedValid}
            aria-describedby="slot-seed-help"
            spellCheck={false}
            autoComplete="off"
            disabled={disabled}
          />
          <button type="button" className="btn btn-ghost" onClick={onNewSeed} disabled={disabled}>
            New seed
          </button>
        </div>
        <span id="slot-seed-help" className={styles.mute} style={{ fontSize: 13 }}>
          8 to 64 letters, digits, - or _.
        </span>
      </div>

      {lastSpin && (
        <div className={styles.receipt}>
          <div className={styles.receiptHead}>
            <span>Last spin</span>
            <span className={styles.stamp} data-state={verification}>
              {verification === "ok" ? "Verified" : verification === "fail" ? "Mismatch" : "Checking"}
            </span>
          </div>
          <p className={styles.receiptNote}>
            {verification === "ok" && "Checked in your browser: the hash matches, and so does the result."}
            {verification === "checking" && "Checking in your browser…"}
            {verification === "fail" && "This spin did not verify. Send the spin ID below to the team."}
          </p>
          <dl className={styles.receiptRows}>
            <dt>Server seed</dt>
            <dd>{lastSpin.serverSeed}</dd>
            <dt>Hash</dt>
            <dd>{lastSpin.serverSeedHash}</dd>
            <dt>Your seed</dt>
            <dd>{lastSpin.clientSeed}</dd>
            <dt>Reel stops</dt>
            <dd>{lastSpin.stops.join(" · ")}</dd>
            <dt>Spin ID</dt>
            <dd>{lastSpin.spinId}</dd>
          </dl>
        </div>
      )}

      {recent.length > 0 && (
        <div className={styles.kv}>
          <span className={styles.kvLabel}>Recent spins</span>
          <ul className={styles.recent}>
            {recent.slice(0, 6).map((s) => (
              <li key={s.spinId}>
                <span>
                  {fmt(s.bet)} in, {s.totalWin > 0 ? <span className={styles.ok}>{fmt(s.totalWin)} back</span> : "0 back"}
                </span>
                <span className={styles.mute}>{new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className={styles.fairFoot}>
        The maths: HMAC-SHA256(server seed, &quot;simp-machine:v1:&quot; + your seed). Byte n, mod 64, is the stop on reel n.
        The reel strips, the paytable and the million-spin check live in the site code under src/games/slot.
      </p>
    </div>
  );
}
