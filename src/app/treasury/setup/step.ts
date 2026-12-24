import type { Address } from "viem";
import type { Launch, TreasuryState } from "@/lib/treasury/state";

/** how many NFTs stay when most of the 50 go too: the number built into the second mover (lib/treasury/mover.ts) */
export const FEW = 5;

/** where the setup stands, from the chain wherever the chain knows it */
export function currentStep(x: {
  launch: Launch | null;
  state?: TreasuryState;
  connected: boolean;
  saved: { second?: Address; fundsDone?: boolean };
  nfts?: { ids: number[]; approved: boolean };
  few?: { approved: boolean };
  keep: number;
}): number {
  if (!x.launch || !x.state) return !x.connected ? 1 : !x.saved.second ? 2 : 3;
  // once the contract has moved, a signer added later doesn't send anyone back to the tests
  if (!x.state.ownsNft) return x.state.tested.length < x.state.owners.length ? 4 : 5;
  if (!x.saved.fundsDone) return 6;
  if (!x.nfts || !x.few || x.nfts.ids.length > x.keep || x.nfts.approved || x.few.approved) return 7;
  return 8;
}
