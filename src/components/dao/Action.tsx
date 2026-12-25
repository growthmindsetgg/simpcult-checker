"use client";

import { useQuery } from "@tanstack/react-query";
import { formatEther, formatUnits, isAddressEqual } from "viem";
import { Addr, Note } from "@/components/treasury/Bits";
import { NFT_ADDRESS } from "@/lib/config";
import { actionLine } from "@/lib/dao";
import { clean } from "@/lib/text";
import { KIND, parseArtwork, type DaoAction } from "@/lib/treasury/actions";
import { readToken } from "@/lib/treasury/holdings";
import { useMonad } from "@/lib/treasury/hooks";
import { listed } from "@/lib/treasury/tokens";
import { commas } from "./words";

/** the token an action sends: undefined while it is being read, null when it doesn't say what it is */
function useToken(a: DaoAction) {
  const client = useMonad();
  return useQuery({
    queryKey: ["token", a.target],
    enabled: a.kind === KIND.token,
    staleTime: Infinity,
    queryFn: () => readToken(client, a.target),
  }).data;
}

/** the action in one line, with the token's own name and decimals once they are known */
export function useActionLine(a: DaoAction): string {
  const token = useToken(a);
  const amount = a.kind === KIND.mon ? formatEther(a.amount) : token && formatUnits(a.amount, token.decimals);
  return actionLine(a, token, amount ? commas(amount) : undefined);
}

/** what the treasury would do if the vote passes, with every address in full */
export function ActionDetails({ a }: { a: DaoAction }) {
  const line = useActionLine(a);
  const token = useToken(a);
  return (
    <div className="space-y-4">
      <p className="text-[16px] text-text [overflow-wrap:anywhere]">{line}.</p>
      {a.kind === KIND.token && <Addr a={a.target} name="Token" />}
      {a.kind === KIND.token && token === null && (
        <p className="num text-[14px] text-dim [overflow-wrap:anywhere]">Amount: {String(a.amount)} of its smallest units. The token doesn&apos;t say how to read that.</p>
      )}
      {a.kind === KIND.token && !listed(a.target) && (
        <Note>This token is not on our list, and anyone can give a token any name. Check its address before you vote.</Note>
      )}
      {a.kind === KIND.nft && <Addr a={a.target} name={isAddressEqual(a.target, NFT_ADDRESS) ? "Collection: Simp Cult" : "Collection"} />}
      {a.kind !== KIND.decision && a.kind !== KIND.artwork && <Addr a={a.to} name="Goes to" />}
      {a.kind === KIND.artwork && <p className="mono break-all text-[13px] text-dim">{clean(a.uri) || "(empty)"}</p>}
      {a.kind === KIND.artwork && parseArtwork(a.uri) !== a.uri && (
        <Note tone="bad">This is not a usable address for the images. If the treasury carried this out, every NFT would lose its picture.</Note>
      )}
    </div>
  );
}
