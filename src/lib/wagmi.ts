import { createConfig, createConnector, cookieStorage, createStorage } from "wagmi";
import { injected, walletConnect } from "wagmi/connectors";
import { CHAIN, RPC_URL, SITE } from "./config";
import { PUBLIC_SERVERS, servers } from "./rpc";

/**
 * Wallet config — security posture:
 *  - Only one Monad chain is configured (mainnet, or testnet with NEXT_PUBLIC_CHAIN=testnet). Nothing on this site ever asks you to
 *    switch to another chain.
 *  - Connectors are limited to injected (EIP-6963 discovered) wallets and
 *    WalletConnect. No custom / unknown providers.
 *  - Visitors' on-chain writes are DAO propose/vote/cancel, the optional
 *    0-value self-transaction used for verification, paying MON for sPoints or
 *    an advert, and swapping USDC or AUSD to MON at the ATM.
 *  - A swap is the only thing that asks a visitor for an approval: for exactly
 *    the amount typed, never more (src/lib/atm/swap.ts).
 *  - The owner's own /treasury/setup page has the only other one:
 *    the main wallet lets the NFT mover, which can only send to the treasury,
 *    move its NFTs, and takes that back once they have moved.
 */
const wcProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;

/**
 * WalletConnect starts only when someone asks for it. The stock connector loads and initialises
 * @walletconnect/ethereum-provider (a large chunk, IndexedDB, the relay) on every page: its setup()
 * and wagmi's reconnect() both call getProvider(). Here getProvider() stays shut until the visitor
 * picks "scan with phone" (enableWalletConnect) or a WalletConnect session was the last one used
 * (wagmi's recentConnectorId), so returning WalletConnect users still reconnect on load.
 */
let wcEnabled = false;
export function enableWalletConnect() {
  wcEnabled = true;
}

type WalletConnectFn = ReturnType<typeof walletConnect>;
function lazyWalletConnect(base: WalletConnectFn) {
  return createConnector<
    Awaited<ReturnType<ReturnType<WalletConnectFn>["getProvider"]>>,
    Record<string, unknown>,
    Record<string, unknown>
  >((config) => {
    const c = base(config);
    const allowed = async () => {
      if (wcEnabled) return true;
      try {
        if ((await config.storage?.getItem("recentConnectorId")) === c.id) wcEnabled = true;
      } catch {}
      return wcEnabled;
    };
    return {
      ...c,
      async setup() {
        if (await allowed()) await c.setup?.call(this);
      },
      async getProvider(params?: { chainId?: number }) {
        if (!(await allowed())) throw new Error("walletconnect not started");
        return c.getProvider.call(this, params);
      },
      async isAuthorized() {
        if (!(await allowed())) return false;
        return c.isAuthorized.call(this);
      },
      // an explicit connect always opens the gate, whoever calls it
      connect: function (this: unknown, ...args: Parameters<typeof c.connect>) {
        wcEnabled = true;
        return c.connect.apply(this, args);
      } as typeof c.connect,
    };
  });
}

export const wagmiConfig = createConfig({
  chains: [CHAIN],
  connectors: [
    injected({ shimDisconnect: true }),
    ...(wcProjectId
      ? [
          lazyWalletConnect(
            walletConnect({
              projectId: wcProjectId,
              showQrModal: true,
              // the provider maps these --wcm-* keys to AppKit's --w3m-* ones. a custom
              // font family stops AppKit preloading fonts.reown.com (blocked by our CSP)
              qrModalOptions: {
                themeMode: "dark",
                themeVariables: {
                  "--wcm-font-family": "var(--font-body), system-ui, sans-serif",
                  "--wcm-accent-color": "#6E54FF",
                  "--wcm-z-index": "1000",
                  "--wcm-container-border-radius": "8px",
                },
              },
              metadata: {
                name: "simp cult",
                description: "simp cult — monad nft collection & dao",
                url: SITE.url,
                icons: [`${SITE.url}/apple-icon`],
              },
            }),
          ),
        ]
      : []),
  ],
  multiInjectedProviderDiscovery: true,
  ssr: true,
  storage: createStorage({ storage: cookieStorage }),
  // CHAIN is mainnet or testnet (picked at build time); only that one gets a transport
  // a visitor's own line can be slow: ten seconds before the next server is asked, not the site's five
  transports: { [CHAIN.id]: servers([RPC_URL, ...PUBLIC_SERVERS], 10_000) } as Record<typeof CHAIN.id, ReturnType<typeof servers>>,
});

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}
