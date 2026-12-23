/**
 * The hand totals, large: the dealer's and yours (or both of a split), side by side over the keys.
 * A figure pops as it changes and the plate takes the result's colour. The seats are there before
 * the first deal, so nothing moves when the cards land. Decorative for screen readers: the voice
 * line and the hidden table description say all of it in words.
 */
import type { TableView } from "../view";
import styles from "./blackjack.module.css";

type Tone = "win" | "lose" | "push" | undefined;
type Plate = { key: string; who: string; n: number | null; tag: string; tone?: Tone; active?: boolean };

const TAG: Record<string, string> = { win: "win", lose: "lose", push: "push", blackjack: "blackjack" };

function plates(t: TableView | null): Plate[] {
  if (!t) {
    return [
      { key: "dealer", who: "Dealer", n: null, tag: "" },
      { key: "0", who: "You", n: null, tag: "" },
    ];
  }
  const done = t.phase === "done";
  const extra = (total: number, soft: boolean) => (total > 21 ? "bust" : soft && total < 21 ? "soft" : "");
  return [
    { key: "dealer", who: "Dealer", n: t.dealer.total, tag: done ? extra(t.dealer.total, t.dealer.soft) : "shows" },
    ...t.hands.map((h, i): Plate => {
      const over = extra(h.total, h.soft);
      const out = done && h.outcome ? h.outcome : null;
      return {
        key: String(i),
        who: t.hands.length > 1 ? `Hand ${i + 1}` : "You",
        n: h.total,
        tag: over === "bust" ? over : out ? TAG[out] : over,
        tone: out === "blackjack" ? "win" : (out ?? (over === "bust" ? "lose" : undefined)),
        active: !done && t.active === i,
      };
    }),
  ];
}

export function Totals({ table, quiet }: { table: TableView | null; quiet: boolean }) {
  return (
    <div className={styles.totals} aria-hidden data-quiet={quiet || undefined} data-testid="bj-totals">
      {plates(table).map((p) => (
        <span key={p.key} className={styles.total} data-tone={p.tone} data-active={p.active || undefined}>
          <span className={styles.totalWho}>
            {p.who}
            {p.tag ? <em>{p.tag}</em> : null}
          </span>
          <b key={p.n ?? "none"}>{p.n ?? "–"}</b>
        </span>
      ))}
    </div>
  );
}
