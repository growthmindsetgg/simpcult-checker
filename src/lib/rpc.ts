import { fallback, http } from "viem";
import { IS_TESTNET } from "./config";

/**
 * Monad's public servers, no key needed. Each turns an internet address away (429) that asks too much at
 * once: the site's host shares its addresses with many other sites, and one visitor's page can do it too.
 */
export const PUBLIC_SERVERS: readonly string[] = IS_TESTNET
  ? []
  : [
      "https://rpc.monad.xyz",
      "https://rpc1.monad.xyz",
      "https://rpc3.monad.xyz",
      "https://rpc2.monad.xyz",
      "https://rpc-mainnet.monadinfra.com",
    ];

/** asks the first server; when it is busy, broken or slow, the next. A revert is an answer, not a failure. */
export const servers = (urls: readonly string[], timeout = 5000) =>
  fallback(
    [...new Set(urls)].map((url) => http(url, { batch: true, timeout })),
    { retryCount: 1, retryDelay: 300 },
  );
