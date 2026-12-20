/**
 * The live rooms for a guest (games/shared/guest.ts): pretend bets against the REAL live rounds,
 * kept in this browser only. Pure (no React, no I/O): useLiveArena calls these instead of the
 * bet, cancel and /me routes, and the tests drive them directly.
 *
 * A guest's stakes become ordinary LiveBetRecords, so the room shows them like anyone's (the cards'
 * "you: 100", the cancel buttons, the result). Each stake settles on its own against the round's
 * revealed winner, the way the server settles a real one; what it would have paid is shown as
 * pretend and never credited.
 */
import { settle, type Lineup } from "../engine";
import { slotInfo, type LiveGame } from "../live/schedule";
import type { LiveBetRecord, LiveMine, LivePublic } from "../live/types";
import { guestPhase, placeGuestStake, cancelGuestStake, settleGuestRound, type GuestSession, type GuestStep } from "../../shared/guest";

/** the guest round id of a live round: its slot number */
export const liveGuestId = (slot: number) => String(slot);

/**
 * After this a live round's result can't be read from the room any more (the round after it has
 * closed, so `previous` has moved on): an unsettled guest round ends as missed.
 */
export const liveGuestExpiry = (game: LiveGame, slot: number) => slotInfo(game, slot + 1).closeAt + 30_000;

/** the guest's balance and stakes for this game's rooms, as /me would answer them (no request) */
export function guestLiveMine(s: GuestSession | null, game: LiveGame, now: number): LiveMine {
  const r = s?.round && s.round.game === game ? s.round : null;
  const bets: LiveBetRecord[] = r
    ? r.stakes
        .map((x): LiveBetRecord => ({
          slot: Number(r.id),
          game,
          hash: r.hash ?? "",
          n: x.n,
          pick: x.pick,
          stake: x.stake,
          at: x.at,
          status: x.status,
          ...(x.win !== undefined ? { win: x.win } : {}),
        }))
        .sort((a, b) => b.at - a.at)
    : [];
  return { now, balance: s?.balance ?? 0, bets };
}

/**
 * A pretend stake on the open round (the caller has checked the room's own limits). `clockOffset`
 * is the server clock minus this browser's (the room measures it): the stored `expiresAt` is in the
 * browser's clock, because the expiry timer (useGuest) runs on Date.now(), so a browser clock that
 * runs fast or slow can't end a try as missed before its round has even run.
 */
export function guestLiveBet(s: GuestSession | null, pub: Pick<LivePublic, "slot" | "serverSeedHash">, pick: number, stake: number, at: number, clockOffset = 0): GuestStep {
  const { slot } = pub;
  return placeGuestStake(s, {
    game: slot.game,
    id: liveGuestId(slot.slot),
    amount: stake,
    pick,
    at,
    hash: pub.serverSeedHash,
    expiresAt: liveGuestExpiry(slot.game, slot.slot) - clockOffset,
  });
}

/** take one pretend stake back (the room's 5 s window is checked by the caller) */
export const guestLiveCancel = (s: GuestSession | null, b: Pick<LiveBetRecord, "game" | "slot" | "n">): GuestStep =>
  b.n === undefined ? { ok: false, error: "that stake can't be cancelled." } : cancelGuestStake(s, { game: b.game, id: liveGuestId(b.slot), n: b.n });

/** settle the guest's round against a revealed winner: what each stake would have paid */
export function guestLiveSettle(s: GuestSession | null, game: LiveGame, slot: number, lineup: Lineup, winner: number, at: number): GuestStep {
  const r = s?.round;
  if (!r || r.game !== game || r.id !== liveGuestId(slot)) return { ok: false, error: "there's no round to settle." };
  const wins: Record<number, number> = {};
  for (const x of r.stakes) if (x.status === "placed") wins[x.n] = settle(lineup, x.pick, x.stake, winner).win;
  return settleGuestRound(s, { game, id: r.id, at, wins });
}

/** the guest's round ended without a readable result (they were away for longer than a round) */
export function guestLiveMissed(s: GuestSession | null, game: LiveGame, at: number): GuestStep {
  const r = s?.round;
  if (!r || r.game !== game) return { ok: false, error: "there's no round to settle." };
  return settleGuestRound(s, { game, id: r.id, at, returned: null });
}

/**
 * Where this room can settle the guest's round from: the round on now (once its show is over), or
 * the round before it (`previous`, once settled); "missed" once the room has moved past both.
 * null: not yet (or not this game's round). `here`: the result is the one on screen.
 */
export function guestLiveOutcome(
  s: GuestSession | null,
  game: LiveGame,
  pub: Pick<LivePublic, "slot" | "lineup" | "reveal" | "previous">,
  showOver: boolean,
): { slot: number; lineup: Lineup; winner: number; here: boolean } | "missed" | null {
  const r = s?.round;
  if (guestPhase(s) !== "playing" || !r || r.game !== game) return null;
  const id = Number(r.id);
  if (pub.slot.slot === id) return pub.reveal && showOver ? { slot: id, lineup: pub.lineup, winner: pub.reveal.winner, here: true } : null;
  if (pub.previous && pub.previous.slot.slot === id) return { slot: id, lineup: pub.previous.lineup, winner: pub.previous.winner, here: false };
  if (pub.slot.slot > id + 1 || (pub.previous && pub.previous.slot.slot > id)) return "missed";
  return null;
}
