import type { NextConfig } from "next";

/**
 * Security headers. CSP is deliberately strict: scripts only from this origin;
 * connections only to our API, Monad RPCs and WalletConnect relays.
 */
const isProd = process.env.NODE_ENV === "production";
const csp = (scripts: string) => [
  "default-src 'self'",
  `script-src ${scripts}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self'",
  "font-src 'self' data:",
  // dev only: a copy of the chain on this computer (anvil), to rehearse with
  `connect-src 'self'${isProd ? "" : " http://127.0.0.1:8545"} https://*.monad.xyz https://rpc-mainnet.monadinfra.com https://*.walletconnect.com https://*.walletconnect.org wss://*.walletconnect.com wss://*.walletconnect.org https://*.reown.com wss://*.reown.com https://api.web3modal.org`,
  "frame-src 'self' https://verify.walletconnect.com https://verify.walletconnect.org https://verify.reown.com https://open.spotify.com https://www.youtube-nocookie.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  // production only: in dev it would turn a phone's http://<LAN IP>:3050 requests into https and break them
  ...(isProd ? ["upgrade-insecure-requests"] : []),
].join("; ");
const cspHeader = (value: string) => [{ key: "Content-Security-Policy", value }];

// dev only: React's dev tooling (stack reconstruction) uses eval
const ours = `'self'${isProd ? "" : " 'unsafe-eval'"}`;
/** src/proxy.ts replaces this on every page: a page's own inline scripts carry its number. Without that number none runs */
const PAGE_CSP = csp(`${ours}${isProd ? "" : " 'unsafe-inline'"}`);
/** scripts of the build; a worker keeps to the rule its own file came with */
const BUILD_CSP = csp(ours);
/** files, and whatever else src/proxy.ts leaves out: nothing there runs a script */
const FILE_CSP = csp("'none'");
/** what the API answers is data or a picture: it loads nothing */
const DATA_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const nextConfig: NextConfig = {
  // Lets parallel dev sessions in one checkout use separate build dirs
  // (e.g. NEXT_DIST_DIR=.next-site). Defaults to .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  reactStrictMode: true,
  // PostHog's API paths end in slashes; don't redirect them (see rewrites)
  skipTrailingSlashRedirect: true,
  poweredByHeader: false,
  serverExternalPackages: ["grammy"],
  // every picture is stored at the size it is shown in, so none is resized on request
  images: { unoptimized: true },
  // PostHog analytics go through our own origin, so the CSP can stay 'self'.
  // Set NEXT_PUBLIC_POSTHOG_HOST=https://eu.i.posthog.com for an EU project.
  async rewrites() {
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST ?? "https://us.i.posthog.com";
    const assets = host.replace(/\/\/(us|eu)\.i\./, "//$1-assets.i.");
    return [
      { source: "/ingest/static/:path*", destination: `${assets}/static/:path*` },
      { source: "/ingest/:path*", destination: `${host}/:path*` },
    ];
  },
  async redirects() {
    return [
      // one host: sign-in (SIWE domain) and the session cookie live on the apex
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.simpcult.com" }],
        destination: "https://simpcult.com/:path*",
        statusCode: 308,
      },
      { source: "/verify", destination: "/join", statusCode: 301 },
      { source: "/security", destination: "/join", statusCode: 301 },
      { source: "/checker", destination: "/", statusCode: 301 },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          ...cspHeader(PAGE_CSP),
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        ],
      },
      // of two rules for one address the later one counts
      { source: "/((?:api|_next/image|favicon.ico|icon.svg|apple-icon).*|.*\\.(?:png|jpg|jpeg|webp|gif|svg|ico|woff2?|glb|gltf|ktx2|mp3|ogg|wav|json|txt|xml))", headers: cspHeader(FILE_CSP) },
      { source: "/_next/static/:path*", headers: cspHeader(BUILD_CSP) },
      { source: "/api/:path*", headers: cspHeader(DATA_CSP) },
      // pictures fetched from elsewhere; a rule set here replaces the route's own, so it is repeated
      { source: "/api/(face|tour/img)", headers: cspHeader(`${DATA_CSP}; sandbox`) },
      // the NFTs' details and pictures: read by marketplaces and wallets on their own pages
      { source: "/nft/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] },
      // a changed picture gets a new folder, so these can be kept
      { source: "/nft/v1/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default nextConfig;
