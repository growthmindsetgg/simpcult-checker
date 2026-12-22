import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import "./globals.css";
import { Providers } from "./providers";
import { Nav } from "@/components/Nav";
import { SimpMusic } from "@/components/SimpMusic";
import { Footer } from "@/components/Footer";
import { Toaster } from "@/components/Toast";
import { SITE } from "@/lib/config";

/* body text: Inter cut to Latin (+ the few arrows/maths symbols the site uses), weights 400–800,
   both axes (opsz, wght) and the cv11/ss01/ss03 features kept: 68KB instead of the full
   344KB InterVariable. Cut with fonttools pyftsubset + varLib.instancer from InterVariable 4.x.
   Preloaded: without it the late swap re-laid the page out after first paint on slow phones. */
const inter = localFont({
  src: "./fonts/InterLatin.woff2",
  variable: "--font-inter",
  display: "swap",
  weight: "400 800",
});

/* casino signage: Bodoni Moda, variable (opsz 6–96 + wght 400–900) */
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

/* ledgers, tickets, numbers. Not preloaded: nothing above the fold needs it before first paint,
   and on a slow phone link the preload competed with the CSS and the hero's fonts */
const mono = localFont({
  src: "../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  variable: "--font-mono",
  display: "swap",
  preload: false,
  weight: "100 800",
  fallback: ["ui-monospace", "SFMono-Regular", "Menlo", "Consolas", "monospace"],
});

const NAME = "Simp Machine";
const DESCRIPTION = "The official Simp Cult site on Monad. Check in, post about Simp Cult and share alpha to earn SIMP Points, then play them in the casino.";
/* the link preview (Telegram, X, Discord, WhatsApp): a 1200x630 card whose middle square also reads
   alone, for apps that crop it. Bump the file name when the art changes, so caches fetch it again. */
const SHARE = {
  title: "Simp Cult: the cult on Monad",
  description: "A live arena and casino, played for SIMP Points. Check in, post and share alpha to earn them. Simp Cult on Monad.",
  image: { url: "/media/og/simpcult-og-v1.jpg", width: 1200, height: 630, alt: "Simp Cult: his face behind her mask. The heart is his, the mask is hers." },
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: `${NAME} · ${SITE.name}`, template: `%s · ${NAME}` },
  description: DESCRIPTION,
  openGraph: {
    title: SHARE.title,
    description: SHARE.description,
    url: SITE.url,
    siteName: SITE.name,
    images: [SHARE.image],
  },
  twitter: { card: "summary_large_image", site: "@monadsimpcult", title: SHARE.title, description: SHARE.description, images: [SHARE.image] },
};

export const viewport: Viewport = { themeColor: "#29133A", colorScheme: "dark", viewportFit: "cover" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // only wagmi's own cookie goes to the client: props are serialised into the
  // page, and the full header would copy the httpOnly session token into HTML
  const raw = (await headers()).get("cookie") ?? "";
  const cookie =
    raw
      .split(/;\s*/)
      .filter((c) => c.startsWith("wagmi."))
      .join("; ") || null;
  return (
    <html lang="en" className={`${inter.variable} ${bodoni.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <a href="#main" className="skip-link">Skip to content</a>
        <Providers cookie={cookie}>
          <Nav />
          <main id="main" className="flex flex-1 flex-col">{children}</main>
          <Footer />
          <Toaster />
          <SimpMusic />
        </Providers>
      </body>
    </html>
  );
}
