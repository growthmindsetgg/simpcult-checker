import type { NextConfig } from "next";

/**
 * Security headers. CSP is deliberately strict: scripts only from this origin;
 * connections only to our API, Monad RPCs and WalletConnect relays.
 */
const isProd = process.env.NODE_ENV === "production";
const csp = [
  "default-src 'self'",
  // next.js inline runtime bootstrap; dev only: React's dev tooling (stack reconstruction) uses eval
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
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

const nextConfig: NextConfig = {
  // Lets parallel dev sessions in one checkout use separate build dirs
  // (e.g. NEXT_DIST_DIR=.next-site). Defaults to .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["grammy"],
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
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        ],
      },
      // the NFTs' details and pictures: read by marketplaces and wallets on their own pages
      { source: "/nft/:path*", headers: [{ key: "Access-Control-Allow-Origin", value: "*" }] },
      // a changed picture gets a new folder, so these can be kept
      { source: "/nft/v1/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default nextConfig;
