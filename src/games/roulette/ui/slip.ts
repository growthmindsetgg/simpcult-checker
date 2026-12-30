/**
 * What the bet slip lists: one line per spot on the felt (chips on the same spot are one bet), the
 * biggest first. Pure, so node can test it.
 */
import { SPOTS } from "../bets";

export type SlipLine = { spot: string; label: string; amount: number };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const name = (spot: string) => {
  const s = SPOTS.get(spot);
  if (!s) return spot;
  return s.kind === "straight" ? `Number ${s.label}` : cap(s.label);
};

export function slipLines(bets: Record<string, number> | readonly { spot: string; amount: number }[]): SlipLine[] {
  const sums = new Map<string, number>();
  const list = Array.isArray(bets) ? bets : Object.entries(bets).map(([spot, amount]) => ({ spot, amount }));
  for (const b of list) if (b.amount > 0) sums.set(b.spot, (sums.get(b.spot) ?? 0) + b.amount);
  return [...sums].map(([spot, amount]) => ({ spot, label: name(spot), amount })).sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));
}
