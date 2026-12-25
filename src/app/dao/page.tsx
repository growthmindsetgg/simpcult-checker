import type { Metadata } from "next";
import { DaoHome } from "./DaoHome";
import { pollsAddress } from "@/lib/polls-contract";
import { daoForPage } from "@/lib/server/treasury";
import archive from "../../../data/archive-proposals.json";

export const metadata: Metadata = { title: "Simp DAO", description: "One wallet, one vote. Simp Cult holders open proposals and decide them with votes on Monad." };

export type ArchivedProposal = {
  id: string;
  /** the number it was posted under ("007"); two votes went out as 010 and the last one had none */
  no: string | null;
  title: string;
  /** where it was held */
  source: string;
  /** the day it was posted (yyyy-mm-dd), or `dateText` when only the month is known; neither = not on record */
  date?: string;
  dateText?: string;
  /** the clock time on the poll as recorded (the time zone isn't on record, so it isn't shown) */
  time?: string;
  /** when it was announced to end */
  until?: string;
  /** who posted it */
  by?: string;
  anonymous?: boolean;
  /** still open when it was recorded */
  open?: boolean;
  note?: string;
  link?: string;
  options: { label: string; votes: number }[];
  /** what won, in a few words */
  result: string;
};

export default async function DaoPage() {
  const dao = await daoForPage();
  return <DaoHome dao={dao} polls={dao ? pollsAddress(dao) : null} archive={archive as ArchivedProposal[]} />;
}
