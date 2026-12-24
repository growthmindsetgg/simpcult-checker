import { getPurse, normAddr } from "@/lib/points/ledger";
import { forfeitLog, forfeitRecord, forfeitWallet, restoreWallet } from "@/lib/points/forfeit";
import { confirmTelegram, removeHandle, removedRecord, telegramStanding, unconfirmTelegram, undoRemoveHandle } from "@/lib/points/telegram";
import { grantDoubleDay, revokeDoubleDay, simpDayRecord } from "@/lib/points/simpday";
import { assertSameOrigin, handle, HttpError, ok, readJson, requireAdmin } from "@/lib/points/http";

export const dynamic = "force-dynamic";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
function addrOf(v: unknown): string {
  if (typeof v !== "string" || !ADDRESS_RE.test(v.trim())) throw new HttpError(400, "send a wallet address (0x…)");
  return normAddr(v.trim());
}

async function status(a: string) {
  const [purse, forfeit, tg, double] = await Promise.all([getPurse(a), forfeitRecord(a), telegramStanding(a), simpDayRecord(a)]);
  return {
    address: a,
    balance: purse.balance,
    sPoints: purse.sPoints,
    forfeit,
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
  const s = await requireAdmin();
  const by = s.address.toLowerCase();
  const b = await readJson<{ address?: string; action?: string; note?: string }>(req);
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
      await unconfirmTelegram(a);
      break;
    case "remove_tg":
      if (note.length < 3) throw new HttpError(400, "add a short reason (the wallet sees it)");
      try {
        await removeHandle(a, by, note);
      } catch {
        throw new HttpError(409, "that wallet has no telegram handle to remove", "no_link");
      }
      break;
    case "undo_remove_tg": {
      const r = await undoRemoveHandle(a, by);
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
      break;
    case "restore":
      await restoreWallet(a, by);
      break;
    default:
      throw new HttpError(400, "action must be confirm_tg, unconfirm_tg, remove_tg, undo_remove_tg, double_day, undo_double_day, forfeit or restore");
  }
  return ok(await status(a));
});
