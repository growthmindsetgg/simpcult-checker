"use client";
/**
 * The bet slip. On a desktop it lies on the right, under the felt: the bets on the table (or the
 * last spin's, with what it did to your points) and "Same bets". Where there's no room for it, the
 * same list opens as a small centred popup from the "Bet" figure, never on its own.
 */
import { useRef } from "react";
import { slipLines, type SlipLine } from "./slip";
import { fmt, type RouletteGameApi } from "./useRouletteGame";
import styles from "./roulette.module.css";

function view(game: RouletteGameApi) {
  if (game.total > 0) return { title: "Your bets", lines: slipLines(game.layout), total: game.total, net: null };
  const last = game.lastSpin;
  if (!last) return { title: "Your bets", lines: [] as SlipLine[], total: 0, net: null };
  // while the ball runs the answer is already here: no result until the wheel has said it
  const net = game.phase === "spinning" ? null : last.totalWin - last.total;
  return { title: "Last spin", lines: slipLines(last.bets), total: last.total, net };
}

function Lines({ lines }: { lines: SlipLine[] }) {
  return (
    <ul className={styles.slipLines}>
      {lines.map((l) => (
        <li key={l.spot}>
          {l.label} <b>{fmt(l.amount)}</b>
        </li>
      ))}
    </ul>
  );
}

const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmt(Math.abs(n))}`;

export function BetSlip({ game }: { game: RouletteGameApi }) {
  const v = view(game);
  return (
    <section className={styles.betSlip} aria-label={v.title} data-testid="rl-slip" data-tone={v.net === null ? undefined : v.net > 0 ? "up" : "down"}>
      <p className={styles.betSlipHead}>
        <span className="t-caps">{v.title}</span>
        {v.net !== null ? <b data-testid="rl-net">{signed(v.net)}</b> : v.total > 0 && <b>{fmt(v.total)}</b>}
      </p>
      {v.lines.length ? <Lines lines={v.lines} /> : <p className={styles.betSlipEmpty}>Your bets are listed here.</p>}
      {game.total === 0 && game.lastTotal > 0 && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => void game.spinAgain()} disabled={!game.canSpinAgain}>
          Same bets · {fmt(game.lastTotal)}
        </button>
      )}
    </section>
  );
}

/** the "Bet" figure as a key: tap it for the list */
export function BetPeek({ game, className, children }: { game: RouletteGameApi; className: string; children: React.ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const v = view(game);
  return (
    <>
      <button type="button" className={`${className} ${styles.betPeek}`} onClick={() => dialog.current?.showModal()} disabled={!v.lines.length} aria-haspopup="dialog">
        {children}
      </button>
      {/* a tap anywhere closes it: it only lists */}
      <dialog ref={dialog} className={styles.betPop} aria-label={v.title} onClick={() => dialog.current?.close()} data-testid="rl-betpop">
        <p className={styles.betSlipHead}>
          <span className="t-caps">{v.title}</span>
          <b>{fmt(v.total)}</b>
        </p>
        <Lines lines={v.lines} />
        <button type="button" className="btn btn-ghost btn-sm">
          Close
        </button>
      </dialog>
    </>
  );
}
