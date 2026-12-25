import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { encodeFunctionData, type Address } from "viem";
import type { Buy } from "../client";
import { PRODUCT_ID, shopAbi, type Deal } from "../pay";
import { NO_PERKS, OFFER, priceOf, worth } from "../prices";

/** A purchase from the button to the wallet: the real useBuy(), between a stand-in server and a stand-in wallet. */
const me = `0x${"0b".repeat(20)}` as Address;
const shop = `0x${"5a".repeat(20)}` as Address;
const data = encodeFunctionData({ abi: shopAbi, functionName: "buy", args: [PRODUCT_ID.spoints, `0x${"11".repeat(32)}`] });
let quote: Deal;
let sent: bigint[] = [];
Object.assign(globalThis, {
  __buyTest: {
    me,
    send: (value: bigint) => void sent.push(value),
    api: async (path: string): Promise<unknown> =>
      path === "/api/shop/quote"
        ? { to: shop, data, value: String(quote.price), mon: 100, worth: { total: quote.total, points: quote.points } }
        : { status: "done", items: [{ product: "spoints", mon: 100, sPoints: quote.total, points: quote.points }], purse: { balance: quote.points, sPoints: quote.total } },
  },
});
const standIns: Record<string, string> = {
  "@/lib/useSession": `
    export const { api } = globalThis.__buyTest;
    export const useSession = () => ({ session: { address: globalThis.__buyTest.me } });
    export const humanError = (e) => e.message;`,
  "@/lib/treasury/hooks": `
    const { me, send } = globalThis.__buyTest;
    const client = { getBalance: async () => 10n ** 24n, estimateGas: async () => 100_000n, getGasPrice: async () => 1n };
    export class StillGoing extends Error {}
    export const useSigner = () => ({ address: me, client, send: async (tx, gas, onHash) => { send(tx.value); onHash("0x${"ab".repeat(32)}"); } });`,
};
type Resolve = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
// the installed types are those of Node 20, which had no registerHooks
const { registerHooks } = (await import("node:module")) as unknown as { registerHooks(hooks: { resolve: Resolve }): void };
registerHooks({
  resolve: (specifier, context, next) => (standIns[specifier] ? { url: `data:text/javascript,${encodeURIComponent(standIns[specifier])}`, shortCircuit: true } : next(specifier, context)),
});
const { useBuy } = await import("../client");

const { buy } = await new Promise<Buy>((ready) => {
  function Page() {
    ready(useBuy());
    return null;
  }
  renderToString(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Page)));
});

/** 100 MON at a given moment, as the page shows it and the server quotes it */
const deal = (at: number): Deal => {
  const price = priceOf(100, NO_PERKS);
  const { total, points } = worth(price, NO_PERKS, at);
  return { price, total, points };
};
const shown = deal(OFFER.until - 1);
const press = (page: Deal, server: Deal) => {
  quote = server;
  sent = [];
  return buy({ product: "spoints", mon: 100, shown: page, shop });
};

test("a quote as good as the page showed: the wallet is asked for that payment, once", async () => {
  const got = await press(shown, shown);
  assert.deepEqual(sent, [shown.price]);
  assert.deepEqual([got?.items[0].sPoints, got?.items[0].points], [16_500, 16_500]);
  // the page was loaded before the offer began
  assert.ok(await press({ ...shown, points: 0 }, shown));
  assert.deepEqual(sent, [shown.price]);
});

test("a quote with fewer Points, fewer sPoints or a higher price: the wallet never opens", async () => {
  for (const [why, server] of Object.entries({
    "one Point fewer": { ...shown, points: shown.points - 1 },
    "no Points": { ...shown, points: 0 },
    "one sPoint fewer": { ...shown, total: shown.total - 1 },
    "dearer": { ...shown, price: shown.price + 1n },
    "the offer ended while the page was open": deal(OFFER.until),
  })) {
    assert.equal(await press(shown, server), null, why);
    assert.deepEqual(sent, [], why);
  }
});
