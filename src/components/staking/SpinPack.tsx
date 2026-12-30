"use client";

import { isAddressEqual } from "viem";
import { useAccount } from "wagmi";
import { gotLine, STEP, whole } from "@/components/atm/words";
import { WalletButton } from "@/components/wallet/WalletButton";
import { WalletLink } from "@/components/wallet/WalletLink";
import { PLAY } from "@/lib/server/playrules";
import { useBuy, useShop } from "@/lib/shop/client";
import { SPINS, toWei } from "@/lib/shop/prices";
import { useSession } from "@/lib/useSession";
import { useMounted } from "@/lib/useMounted";
import s from "./staking.module.css";

/** 99 MON for 40 more slot spins: one payment, straight to the Simp treasury, no end date */
export function SpinPack({ compact = false, onGot }: { compact?: boolean; onGot?: () => void }) {
  const mounted = useMounted();
  const { session } = useSession();
  const { address } = useAccount();
  const shop = useShop();
  const buying = useBuy();
  const busy = !["idle", "done", "error"].includes(buying.step);
  const wrongWallet = mounted && !!session && (!address || !isAddressEqual(address, session.address));

  const pay = async () => {
    if (!shop.paysTo) return;
    const got = await buying.buy({ product: "spins", mon: SPINS.mon, shown: { price: toWei(SPINS.mon), total: 0, points: 0 }, shop: shop.paysTo.address });
    if (got) onGot?.();
  };

  return (
    <div className={s.pack}>
      {!mounted || !session ? (
        <WalletButton label="Sign in to buy spins" />
      ) : (
        <button type="button" className={`btn btn-primary ${compact ? "" : "btn-lg"}`} disabled={!shop.open || busy || wrongWallet} onClick={pay}>
          {busy ? (buying.step === "delivering" ? "Adding your spins…" : STEP[buying.step]) : `Get ${SPINS.spins} spins for ${SPINS.mon} MON`}
        </button>
      )}
      <p className={s.small} role="status" data-tone={buying.step === "error" ? "bad" : buying.step === "done" ? "ok" : undefined}>
        {buying.step === "error"
          ? buying.error
          : buying.step === "done" && buying.got
            ? gotLine(buying.got)
            : !shop.open && !shop.loading
              ? shop.note
              : session && wrongWallet
                ? <><WalletLink>Connect the wallet you signed in with</WalletLink> to pay.</>
                : `They start when your free spins run out, up to ${whole(PLAY.spins.extra)} a day, and have no end date.`}
      </p>
    </div>
  );
}
