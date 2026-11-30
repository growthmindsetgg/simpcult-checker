"use client";

import { BET_STEPS, TARGET_RTP } from "../config";
import type { HandResponse, RecentHand } from "../types";
import type { Verification } from "./useBlackjack";
import styles from "./blackjack.module.css";

const fmt = (n: number) => n.toLocaleString("en-US");

/** the house rules, as printed on the table card */
export function Rules({ bet }: { bet: number }) {
  return (
    <div className={styles.prose}>
      <ul className={styles.rulesList}>
        <li>Six decks, shuffled fresh for every hand.</li>
        <li>Get closer to 21 than the dealer without going over. Aces count 1 or 11, faces 10.</li>
        <li>Blackjack (an ace and a ten-value card as your first two) pays 3 to 2.</li>
        <li>The dealer draws to 16 and stands on every 17, soft 17 included.</li>
        <li>With an ace or a ten showing, the dealer checks for blackjack first. If it’s there, the hand ends and you lose only your bet (or push with your own blackjack).</li>
        <li>Double on any first two cards, after a split too: one more card, twice the bet.</li>
        <li>Split two cards of the same value once. Split aces get one card each, and 21 after a split pays 1 to 1.</li>
        <li>No insurance, no surrender.</li>
      </ul>
      <div>
        <div className={styles.payRow}>
          <span>Blackjack</span>
          <b>
            3 to 2 · {fmt(bet)} pays {fmt((bet * 3) / 2)}
          </b>
        </div>
        <div className={styles.payRow}>
          <span>Win</span>
          <b>
            1 to 1 · {fmt(bet)} pays {fmt(bet)}
          </b>
        </div>
        <div className={styles.payRow}>
          <span>Push</span>
          <b>your {fmt(bet)} comes back</b>
        </div>
      </div>
      <p>
        Bets: {BET_STEPS.map(fmt).join(", ")} points. Played well (basic strategy), the table returns about{" "}
        {(TARGET_RTP * 100).toFixed(1)}% of every opening bet over the long run, checked over 21 million simulated hands. Keys: Space or Enter
        deals, H hits, S stands, D doubles, P splits, the arrow keys change the bet.
      </p>
      <p>SIMP Points only. They are play points, never money.</p>
    </div>
  );
}

type FairProps = {
  hash: string | null;
  nonce: number | null;
  live: HandResponse | null;
  clientSeed: string;
  seedValid: boolean;
  onSeedChange: (s: string) => void;
  onNewSeed: () => void;
  lastHand: HandResponse | null;
  verification: Verification;
  recent: RecentHand[];
  disabled: boolean;
};

export function Fairness({ hash, nonce, live, clientSeed, seedValid, onSeedChange, onNewSeed, lastHand, verification, recent, disabled }: FairProps) {
  return (
    <div className={styles.prose}>
      <p>
        Before every hand the table locks in a secret server seed and shows you its fingerprint (a SHA-256 hash) and the hand number it
        will deal. Your browser adds a fresh
        seed of its own, picked after the lock, and the two together shuffle six decks. The dealer only ever sends the cards you’re allowed to
        see. When the hand is over the secret is revealed, and your browser re-shuffles and re-plays the hand to confirm nothing changed.
      </p>

      {live ? (
        <div className={styles.kv}>
          <span className={styles.kvLabel}>this hand is locked to</span>
          <span className={styles.hash}>{live.serverSeedHash}</span>
          <span className={styles.kvLabel}>with your seed · hand number</span>
          <span className={styles.hash}>
            {live.clientSeed} · {live.nonce}
          </span>
        </div>
      ) : (
        <>
          <div className={styles.kv}>
            <span className={styles.kvLabel}>next hand is locked to</span>
            <span className={styles.hash}>{hash ?? "preparing…"}</span>
            <span className={styles.kvLabel}>as hand number</span>
            <span className={styles.hash}>{nonce ?? "…"}</span>
          </div>
          <div className={styles.kv}>
            <label className={styles.kvLabel} htmlFor="bj-client-seed">
              your seed for the next hand (new every hand, or type your own)
            </label>
            <div className={styles.seedRow}>
              <input
                id="bj-client-seed"
                className={styles.seedInput}
                value={clientSeed}
                onChange={(e) => onSeedChange(e.target.value.trim().slice(0, 64))}
                aria-invalid={!seedValid}
                aria-describedby="bj-seed-help"
                spellCheck={false}
                autoComplete="off"
                disabled={disabled}
              />
              <button type="button" className="btn btn-ghost" onClick={onNewSeed} disabled={disabled}>
                New seed
              </button>
            </div>
            <span id="bj-seed-help" className={styles.mute} style={{ fontSize: 12 }}>
              8 to 64 letters, digits, - or _.
            </span>
          </div>
        </>
      )}

      {lastHand?.serverSeed && (
        <div className={styles.receipt}>
          <div className={styles.receiptHead}>
            <span>Last hand</span>
            <span className={styles.stamp} data-state={verification}>
              {verification === "ok" ? "verified" : verification === "fail" ? "mismatch" : "checking"}
            </span>
          </div>
          <p className={styles.receiptNote}>
            {verification === "ok" && "Re-shuffled and re-played in your browser: the hash matches, and so does every card and the payout."}
            {verification === "checking" && "Checking in your browser…"}
            {verification === "fail" && "This hand did not verify. Send the hand id below to the team."}
          </p>
          <dl className={styles.receiptRows}>
            <dt>server seed</dt>
            <dd>{lastHand.serverSeed}</dd>
            <dt>hash</dt>
            <dd>{lastHand.serverSeedHash}</dd>
            <dt>your seed</dt>
            <dd>{lastHand.clientSeed}</dd>
            <dt>hand number</dt>
            <dd>{lastHand.nonce}</dd>
            <dt>your moves</dt>
            <dd>{lastHand.actions && lastHand.actions.length ? lastHand.actions.join(", ") : "none"}</dd>
            <dt>dealer</dt>
            <dd>{lastHand.table.dealer.cards.join(" ")}</dd>
            <dt>you</dt>
            <dd>{lastHand.table.hands.map((h) => h.cards.join(" ")).join(" / ")}</dd>
            <dt>hand</dt>
            <dd>{lastHand.handId}</dd>
          </dl>
        </div>
      )}

      {recent.length > 0 && (
        <div className={styles.kv}>
          <span className={styles.kvLabel}>recent hands</span>
          <ul className={styles.recent}>
            {recent.slice(0, 6).map((h) => (
              <li key={h.handId}>
                <span>
                  {fmt(h.staked)} in, {h.returned > 0 ? <span className={styles.ok}>{fmt(h.returned)} back</span> : "0 back"}
                </span>
                <span className={styles.mute}>{new Date(h.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className={styles.fairFoot}>
        The maths: block n of the stream is <code>HMAC-SHA256(server seed, &quot;simp-21:v1:&quot; + your seed + &quot;:&quot; + hand number + &quot;:&quot; + n)</code>,
        read as 32-bit words. The shoe is cards 0 to 311 in a forward Fisher–Yates shuffle: position i swaps with i + (word mod (312 − i)), and
        a word that would bias the modulo is skipped. Cards are dealt from position 0: you, the dealer, you, the dealer’s hole card, then in
        order. The rules engine, the shuffle and a 21-million-hand check live in the site code under src/games/blackjack.
      </p>
    </div>
  );
}
