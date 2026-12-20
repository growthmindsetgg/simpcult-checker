import { notFound } from "next/navigation";
import { CroupierLab } from "./CroupierLab";

/** Dev-only playground for the croupiers (roulette and blackjack). 404 in production builds. */
export default function CroupierLabPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <CroupierLab />;
}
