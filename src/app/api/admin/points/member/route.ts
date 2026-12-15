import { getBalance, normAddr } from "@/lib/points/ledger";
import { forfeitLog, forfeitRecord, forfeitWallet, restoreWallet } from "@/lib/points/forfeit";
import { confirmTelegram, removeHandle, removedRecord, telegramStanding, unconfirmTelegram, undoRemoveHandle } from "@/lib/points/telegram";
import { assertSameOrigin, handle, HttpError, ok, readJson, requireAdmin } from "@/lib/points/http";

export const dynamic = "force-dynamic";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
function addrOf(v: unknown): string {
  if (typeof v !== "string" || !ADDRESS_RE.test(v.trim())) throw new HttpError(400, "send a wallet address (0x…)");
  return normAddr(v.trim());
}

async function status(a: string) {
  const [balance, forfeit, tg] = await Promise.all([getBalance(a), forfeitRecord(a), telegramStanding(a)]);
  return {
    address: a,
    balance,
    forfeit,
    telegram: tg.link ? { handle: tg.link.handle, method: tg.link.method, confirmed: tg.confirmed, shown: !!tg.publicName } : null,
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
    case "restore":
      await restoreWallet(a, by);
      break;
    default:
      throw new HttpError(400, "action must be confirm_tg, unconfirm_tg, remove_tg, undo_remove_tg, forfeit or restore");
  }
  return ok(await status(a));
});
