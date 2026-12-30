import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import "./globals.css";
import { Providers } from "./providers";
import { Analytics } from "@/components/Analytics";
import { Nav } from "@/components/Nav";
import { SimpMusic } from "@/components/SimpMusic";
import { Footer } from "@/components/Footer";
import { Toaster } from "@/components/Toast";
import { offerNow, stripClosed } from "@/components/offer/where";
import { SITE } from "@/lib/config";
import { switchedOn } from "@/lib/server/redis";

/* The three game faces (v0.7.5), all SIL OFL 1.1, Latin cuts as published by Fontsource:
   Saira Condensed 800 for callouts and the big headings, Saira for buttons, labels and every
   number (tabular figures on for the whole site in globals.css, so a counting balance never jitters), Hanken Grotesk for
   reading text. 86KB together, preloaded: they are what the first paint is set in. */
const callout = localFont({
  src: "./fonts/SairaCondensed-800.woff2",
  variable: "--font-callout",
  display: "swap",
  weight: "800",
  fallback: ["Arial Narrow", "Impact", "sans-serif"],
});
const ui = localFont({
  src: "./fonts/Saira-var.woff2",
  variable: "--font-ui",
  display: "swap",
  weight: "100 900",
});
const body = localFont({
  src: "./fonts/HankenGrotesk-var.woff2",
  variable: "--font-body",
  display: "swap",
  weight: "100 900",
});

/* the brand's own signage only: the wordmark, neon signs, cards and felt. Bodoni Moda, variable
   (opsz 6–96 + wght 400–900) */
const bodoni = localFont({
  src: [
    { path: "../../node_modules/@fontsource-variable/bodoni-moda/files/bodoni-moda-latin-standard-normal.woff2", style: "normal" },
    { path: "../../node_modules/@fontsource-variable/bodoni-moda/files/bodoni-moda-latin-standard-italic.woff2", style: "italic" },
  ],
  variable: "--font-bodoni",
  display: "swap",
  weight: "400 900",
  fallback: ["Didot", "Georgia", "serif"],
});

const NAME = "Simp Machine";
const DESCRIPTION = "The official Simp Cult site on Monad. Check in, post about Simp Cult and share alpha to earn SIMP Points, then play them in the casino.";
/* the link preview (Telegram, X, Discord, WhatsApp): a 1200x630 card whose middle square also reads
   alone, for apps that crop it. Bump the file name when the art changes, so caches fetch it again. */
const SHARE_IMAGE = {
  url: "/media/og/simpcult-og-v1.jpg",
  width: 1200,
  height: 630,
  alt: "Simp Cult: his face behind her mask. The heart is his, the mask is hers.",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: `${NAME} · ${SITE.name}`, template: `%s · ${NAME}` },
  description: DESCRIPTION,
  // no title, description or address here: each page's own go into its preview
  openGraph: { siteName: SITE.name, images: [SHARE_IMAGE] },
  twitter: { card: "summary_large_image", site: "@monadsimpcult", images: [SHARE_IMAGE] },
};

export const viewport: Viewport = { themeColor: "#2c0e6b", colorScheme: "dark", viewportFit: "cover" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // only wagmi's own cookie goes to the client: props are serialised into the
  // page, and the full header would copy the httpOnly session token into HTML
  const raw = (await headers()).get("cookie") ?? "";
  const cookie =
    raw
      .split(/;\s*/)
      .filter((c) => c.startsWith("wagmi."))
      .join("; ") || null;
  // decided here, so the page has room for the offer's strip from its first paint; no advert while sales are paused
  const offer = offerNow() && !switchedOn(process.env.SHOP_PAUSED);
  return (
    // the attribute tells Next to switch the smooth scrolling of globals.css off while it changes the page
    <html lang="en" data-scroll-behavior="smooth" className={`${callout.variable} ${ui.variable} ${body.variable} ${bodoni.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <a href="#main" className="skip-link">Skip to content</a>
        <Providers cookie={cookie}>
          <Nav offer={offer} offerClosed={offer && stripClosed(raw)} />
          <main id="main" className="flex flex-1 flex-col">{children}</main>
          <Footer />
          <Toaster />
          <SimpMusic />
        </Providers>
        <Analytics />
      </body>
    </html>
  );
}
