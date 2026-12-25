import { seasonAt } from "@/lib/points/config";
import { getPurse, normAddr } from "@/lib/points/ledger";
import { forfeitLog, forfeitRecord, forfeitWallet, restoreWallet } from "@/lib/points/forfeit";
import { confirmTelegram, removeHandle, removedRecord, telegramStanding, unconfirmTelegram, undoRemoveHandle } from "@/lib/points/telegram";
import { grantDoubleDay, revokeDoubleDay, simpDayRecord } from "@/lib/points/simpday";
import { changeStrike, strikesOf } from "@/lib/points/snapshots";
import { requireAdmin } from "@/lib/points/admin";
import { assertSameOrigin, handle, HttpError, ok, readJson } from "@/lib/points/http";

export const dynamic = "force-dynamic";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
function addrOf(v: unknown): string {
  if (typeof v !== "string" || !ADDRESS_RE.test(v.trim())) throw new HttpError(400, "send a wallet address (0x…)");
  return normAddr(v.trim());
}

/** what takes from a wallet or gives to it: only an admin wallet may, where one is listed */
const NEEDS_WALLET = ["forfeit", "restore", "clear_strike", "undo_clear_strike"];

const tgBusy = () => new HttpError(409, "another change to that wallet's telegram is being saved. try again in a moment.", "busy");
const isBusy = (e: unknown) => (e as Error)?.message === "busy";

async function status(a: string) {
  const [purse, forfeit, tg, double, strikes] = await Promise.all([getPurse(a), forfeitRecord(a), telegramStanding(a), simpDayRecord(a), strikesOf(a)]);
  return {
    address: a,
    balance: purse.balance,
    sPoints: purse.sPoints,
    forfeit,
    /** the snapshots that found no NFT in it, per season: this one, and the last one until it is settled */
    strikes,
    /** today's 2×: switched on by the wallet's own post, or by an admin */
    double: double ? { by: double.kind === "admin" ? "admin" : "post", at: double.at, note: double.note ?? null } : null,
    telegram: tg.link ? { handle: tg.link.handle, method: tg.link.method, confirmed: tg.confirmed, shown: tg.publicName?.via === "telegram" } : null,
    removed: await removedRecord(a),
  };
}

/**
 * Admin wallet tools (2026-12-15):
 *   GET  ?address=0x…            → balance, forfeit record, telegram status (+ recent forfeit log)
 *   POST { address, action, note }
 *        action "confirm_tg"      → mark the wallet's Telegram handle as checked in the Simp Cult group
 *        action "unconfirm_tg"    → drop that mark
 *        action "remove_tg"       → take the handle off (wrong / not in the group; note required, logged)
 *        action "undo_remove_tg"  → unblock the removed handle and put it back (if the wallet has no
 *                                   other handle now and nobody took it meanwhile)
 *        action "forfeit"         → take ALL its points (idempotent; note required)
 *        action "double_day"      → everything the wallet earns today counts 2× (until 00:00 UTC; note required)
 *        action "undo_double_day" → take that back (points already paid stay)
 *        action "restore"         → pay a forfeit back (idempotent)
 *        action "clear_strike"    → take the wallet off the season's struck list (it was missing at a
 *                                   snapshot), so it counts as a holder again; { season } for the
 *                                   last season while that isn't settled, else this one
 *        action "undo_clear_strike" → put it back on that list
 */
export const GET = handle(async (req: Request) => {
  await requireAdmin();
  const q = new URL(req.url).searchParams.get("address");
  const log = await forfeitLog(20);
  if (!q) return ok({ log });
  return ok({ ...(await status(addrOf(q))), log });
});

export const POST = handle(async (req: Request) => {
  assertSameOrigin(req);
  await requireAdmin();
  const b = await readJson<{ address?: string; action?: string; note?: string; season?: number }>(req);
  const s = await requireAdmin({ wallet: NEEDS_WALLET.includes(String(b.action)) });
  const by = s.address.toLowerCase();
  const a = addrOf(b.address);
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 200) : "";
  switch (b.action) {
    case "confirm_tg":
      try {
        await confirmTelegram(a, by);
      } catch {
        throw new HttpError(409, "that wallet has no telegram handle to confirm", "no_link");
      }
      break;
    case "unconfirm_tg":
      await unconfirmTelegram(a, by);
      break;
    case "remove_tg":
      if (note.length < 3) throw new HttpError(400, "add a short reason (the wallet sees it)");
      try {
        await removeHandle(a, by, note);
      } catch (e) {
        if (isBusy(e)) throw tgBusy();
        throw new HttpError(409, "that wallet has no telegram handle to remove", "no_link");
      }
      break;
    case "undo_remove_tg": {
      const r = await undoRemoveHandle(a, by).catch((e) => {
        throw isBusy(e) ? tgBusy() : e;
      });
      if (r === "none") throw new HttpError(404, "nothing to undo for that wallet", "none");
      if (r === "taken") throw new HttpError(409, "another wallet has taken that handle since", "taken");
      break;
    }
    case "forfeit":
      if (note.length < 3) throw new HttpError(400, "add a short reason (it's kept in the forfeit log)");
      await forfeitWallet(a, by, note);
      break;
    case "double_day":
      if (note.length < 3) throw new HttpError(400, "Add a short reason for the 2× day.");
      if (!(await grantDoubleDay(a, by, note))) throw new HttpError(409, "This wallet already has its 2× today.", "already");
      console.log("[points] admin 2x day", a, "by", by, note);
      break;
    case "undo_double_day":
      if (!(await revokeDoubleDay(a))) throw new HttpError(409, "There is no admin 2× to take back today.", "none");
      console.log("[points] admin 2x day taken back", a, "by", by);
      break;
    case "restore":
      await restoreWallet(a, by);
      break;
    case "clear_strike":
    case "undo_clear_strike": {
      const now = seasonAt();
      const season = b.season === undefined || b.season === null ? now : Number(b.season);
      if (season < 1 || (season !== now && season !== now - 1)) throw new HttpError(400, "season must be this one or the last one");
      await changeStrike(b.action === "clear_strike" ? "clear" : "undo_clear", a, by, season);
      break;
    }
    default:
      throw new HttpError(400, "action must be confirm_tg, unconfirm_tg, remove_tg, undo_remove_tg, double_day, undo_double_day, forfeit, restore, clear_strike or undo_clear_strike");
  }
  return ok(await status(a));
});
