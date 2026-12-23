"use client";

import { useQuery } from "@tanstack/react-query";
import { formatEther, formatUnits, isAddressEqual } from "viem";
import { Addr } from "@/components/treasury/Bits";
import { NFT_ADDRESS } from "@/lib/config";
import { actionLine } from "@/lib/dao";
import { KIND, type DaoAction } from "@/lib/treasury/actions";
import { readToken } from "@/lib/treasury/holdings";
import { useMonad } from "@/lib/treasury/hooks";

/** the action in one line, with the token's own name and decimals once they are known */
export function useActionLine(a: DaoAction): string {
  const client = useMonad();
  const { data: token } = useQuery({
    queryKey: ["token", a.target],
    enabled: a.kind === KIND.token,
    staleTime: Infinity,
    queryFn: () => readToken(client, a.target),
  });
  return actionLine(a, token, a.kind === KIND.mon ? formatEther(a.amount) : token ? formatUnits(a.amount, token.decimals) : undefined);
}

/** what the treasury would do if the vote passes, with every address in full */
export function ActionDetails({ a }: { a: DaoAction }) {
  const line = useActionLine(a);
  return (
    <div className="space-y-4">
      <p className="text-[16px] text-text [overflow-wrap:anywhere]">{line}.</p>
      {a.kind === KIND.token && <Addr a={a.target} name="Token" />}
      {a.kind === KIND.nft && <Addr a={a.target} name={isAddressEqual(a.target, NFT_ADDRESS) ? "Collection: Simp Cult" : "Collection"} />}
      {a.kind !== KIND.decision && a.kind !== KIND.artwork && <Addr a={a.to} name="Goes to" />}
      {a.kind === KIND.artwork && <p className="mono break-all text-[13px] text-dim">{a.uri}</p>}
    </div>
  );
}
