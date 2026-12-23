"use client";

import { colorOf } from "../config";
import type { RecentRoulette, RouletteSpinResponse } from "../types";
import type { Verification } from "./useRouletteGame";
import styles from "./roulette.module.css";

type Props = {
  hash: string | null;
  nonce: number | null;
  clientSeed: string;
  seedValid: boolean;
  onSeedChange: (s: string) => void;
  onNewSeed: () => void;
  lastSpin: RouletteSpinResponse | null;
  verification: Verification;
  recent: RecentRoulette[];
  disabled: boolean;
};

const fmt = (n: number) => n.toLocaleString("en-US");

export function Fairness({ hash, nonce, clientSeed, seedValid, onSeedChange, onNewSeed, lastSpin, verification, recent, disabled }: Props) {
  return (
    <div className={styles.fair}>
      <p className={styles.fairIntro}>
        before you bet, the table locks in a secret server seed and shows you its fingerprint (a sha-256 hash) and this
        spin’s number, the nonce. your spin mixes that seed with a fresh seed from your browser, picked after the lock.
        afterwards the secret is revealed, and your browser works out the winning number again to confirm nothing changed.
      </p>

      <div className={styles.kv}>
        <span className={styles.kvLabel}>next spin is locked to</span>
        <span className={styles.hash}>{hash ?? "preparing…"}</span>
        <span className={styles.kvLabel}>nonce</span>
        <span className={styles.hash}>{nonce ?? "…"}</span>
      </div>

      <div className={styles.kv}>
        <label className={styles.kvLabel} htmlFor="rl-client-seed">
          your seed for the next spin (new every spin, or type your own)
        </label>
        <div className={styles.seedRow}>
          <input
            id="rl-client-seed"
            className={styles.seedInput}
            value={clientSeed}
            onChange={(e) => onSeedChange(e.target.value.trim().slice(0, 64))}
            aria-invalid={!seedValid}
            spellCheck={false}
            autoComplete="off"
            disabled={disabled}
          />
          <button type="button" className="btn btn-ghost" onClick={onNewSeed} disabled={disabled}>
            New seed
          </button>
        </div>
      </div>

      {lastSpin && (
        <div className={styles.receipt}>
          <div className={styles.receiptHead}>
            <span>last spin</span>
            <span className={styles.stamp} data-state={verification}>
              {verification === "ok" ? "verified" : verification === "fail" ? "mismatch" : "checking"}
            </span>
          </div>
          <p className={styles.receiptNote}>
            {verification === "ok" && "checked in your browser: the hash matches, and so do the number and the payout."}
            {verification === "checking" && "checking in your browser…"}
            {verification === "fail" && "this spin did not verify. send the spin id below to the team."}
          </p>
          <dl className={styles.receiptRows}>
            <dt>number</dt>
            <dd>
              {lastSpin.pocket} {colorOf(lastSpin.pocket)}
            </dd>
            <dt>server seed</dt>
            <dd>{lastSpin.serverSeed}</dd>
            <dt>hash</dt>
            <dd>{lastSpin.serverSeedHash}</dd>
            <dt>your seed</dt>
            <dd>{lastSpin.clientSeed}</dd>
            <dt>nonce</dt>
            <dd>{lastSpin.nonce}</dd>
            <dt>staked</dt>
            <dd>{fmt(lastSpin.total)}</dd>
            <dt>returned</dt>
            <dd>{fmt(lastSpin.totalWin)}</dd>
            <dt>spin</dt>
            <dd>{lastSpin.spinId}</dd>
          </dl>
        </div>
      )}

      {recent.length > 0 && (
        <div className={styles.kv}>
          <span className={styles.kvLabel}>recent spins</span>
          <ul className={styles.recentList}>
            {recent.slice(0, 8).map((s) => (
              <li key={s.spinId}>
                <span>
                  <b className={styles.recentNum} data-color={colorOf(s.pocket)}>
                    {s.pocket}
                  </b>{" "}
                  {fmt(s.total)} in, {s.totalWin > 0 ? <span className={styles.ok}>{fmt(s.totalWin)} back</span> : "0 back"}
                </span>
                <span className={styles.mute}>{new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.kv}>
        <span className={styles.kvLabel}>check it yourself</span>
        <ol className={styles.steps}>
          <li>sha-256 of the revealed server seed must equal the hash you were shown before the spin.</li>
          <li>
            compute HMAC-SHA256 with the server seed as the key and the message
            <code> simp-roulette:v1:&lt;your seed&gt;:&lt;nonce&gt;:0</code>.
          </li>
          <li>
            read the 32 bytes as eight big-endian 32-bit numbers. take the first one below 4,294,967,289 (the largest
            multiple of 37 under 2³²). that number mod 37 is the winning number, 0 to 36.
          </li>
          <li>if all eight are at or above it (about one digest in 10⁷⁰), hash again with :1 on the end, then :2, and so on.</li>
        </ol>
      </div>

      <div className={styles.kv}>
        <span className={styles.kvLabel}>the same number twice in a row?</span>
        <p className={styles.fairIntro}>
          it happens, and it should: every spin starts fresh, so the last number has the same 1 in 37 chance as any other.
          over 20 spins you’ll see a back-to-back repeat about 4 times in 10.
        </p>
      </div>

      <p className={styles.fairFoot}>
        each server seed is used for exactly one spin. skipping the high values (rejection sampling) keeps every number
        exactly equally likely. the bet table, the payouts and the million-spin check live in the site code under
        src/games/roulette.
      </p>
    </div>
  );
}
