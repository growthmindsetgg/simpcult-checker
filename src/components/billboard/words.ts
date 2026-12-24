import { formatEther } from "viem";
import { BOARD_DAYS, PRICE_MON, SPOTS, phaseAt, type Ad, type Wait } from "@/lib/billboard/rules";

export const PRICE = `${PRICE_MON.toLocaleString("en-US")} MON`;

/** a payment to the last digit: this is what goes back if the advert is refused */
export function exactMon(wei: string): string {
  const [n, d] = formatEther(BigInt(wei)).split(".");
  return `${BigInt(n).toLocaleString("en-US")}${d ? `.${d}` : ""} MON`;
}

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const minute = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const onDay = (t: number) => day.format(t);
export const atTime = (t: number) => minute.format(t);

/** for a paid advert the board has no room for yet */
export const waitLine = (w: Wait) => `All ${SPOTS} spots are taken, so it waits its turn. ${w.from ? `A spot should open for it on ${atTime(w.from)}.` : "It goes up when one of them ends."} It still gets its full ${BOARD_DAYS} days.`;

/** where an advert stands, in the buyer's words */
export function standing(ad: Ad, now: number, wait?: Wait): { label: string; tone: "plain" | "wait" | "live" | "bad"; note: string } {
  const back = ad.returnedAt ? `Your MON was sent back on ${onDay(ad.returnedAt)}.` : `${ad.paid ? `Your ${exactMon(ad.paid.wei)}` : "Your MON"} will be sent back to the wallet that paid, by hand, from the treasury.`;
  const phase = phaseAt(ad, now);
  if (phase === "refused") return { label: "Refused", tone: "bad", note: `${ad.reason ?? "No reason given."} ${back}` };
  if (ad.orphan === "twice") return { label: "Paid twice", tone: "wait", note: `This advert was already paid for. ${back}` };
  if (ad.orphan === "lost") return { label: "Payment without an advert", tone: "wait", note: `The draft was removed before the payment arrived. ${back}` };
  if (ad.orphan === "short") return { label: "Paid too little", tone: "wait", note: `An advert costs ${PRICE}. ${back}` };
  if (phase === "paid" && wait) return { label: "Paid, waiting for a spot", tone: "wait", note: `${waitLine(wait)} An admin reads it before it shows.` };
  if (phase === "paid") return { label: "Paid, waiting for review", tone: "wait", note: `An admin reads it before it shows. Your ${BOARD_DAYS} days start when it is approved.` };
  if (phase === "live") return { label: "On the board", tone: "live", note: `From ${atTime(ad.startsAt!)} to ${atTime(ad.endsAt!)}.` };
  if (phase === "over") return { label: "Finished", tone: "plain", note: `It ran from ${onDay(ad.startsAt!)} to ${onDay(ad.endsAt!)}.` };
  return { label: "Draft", tone: "plain", note: "Not paid yet. Nobody else can see it." };
}
