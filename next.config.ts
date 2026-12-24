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
  "frame-src 'self' https://verify.walletconnect.com https://verify.walletconnect.org https://verify.reown.com",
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
  // PostHog's API paths end in slashes; don't redirect them (see rewrites)
  skipTrailingSlashRedirect: true,
  poweredByHeader: false,
  serverExternalPackages: ["grammy"],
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
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
        ],
      },
    ];
  },
};

export default nextConfig;
