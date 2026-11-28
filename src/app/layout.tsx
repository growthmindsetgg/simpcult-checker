import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import "./globals.css";
import { Providers } from "./providers";
import { Nav } from "@/components/Nav";
import { Footer } from "@/components/Footer";
import { Toaster } from "@/components/Toast";
import { SITE } from "@/lib/config";

/* body text: the full InterVariable (344KB, every script), kept because the body's
   cv11/ss01/ss03 (single-storey a, open digits, round quotes) are part of the look and Google's
   Inter subsets strip them (checked: the features change nothing there). Still preloaded: measured
   without the preload, the late swap re-laid the page out after first paint, and on a slow phone
   (Slow 4G, 6x CPU) the home LCP went from ~6-7 s to ~9.4 s; on a mid phone it made no difference.
   A Latin subset that keeps those features (~50KB) is the real fix; it needs a font subsetter. */
const inter = localFont({
  src: "./fonts/InterVariable.woff2",
  variable: "--font-inter",
  display: "swap",
  weight: "100 900",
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

const NAME = "simp machine";
const DESCRIPTION = "check in, post, bring alpha. stack SIMP Points and feed them to the machine. the simp cult on monad.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  title: { default: `${NAME} · ${SITE.name}`, template: `%s · ${NAME}` },
  description: DESCRIPTION,
  openGraph: {
    title: NAME,
    description: DESCRIPTION,
    url: SITE.url,
    siteName: SITE.name,
    images: [{ url: "/media/nft/simp-137.webp", width: 480, height: 480, alt: "simp cult #137" }],
  },
  twitter: { card: "summary", site: "@monadsimpcult" },
};

export const viewport: Viewport = { themeColor: "#29133A", colorScheme: "dark", viewportFit: "cover" };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const cookie = (await headers()).get("cookie");
  return (
    <html lang="en" className={`${inter.variable} ${bodoni.variable} ${mono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <a href="#main" className="skip-link">skip to content</a>
        <Providers cookie={cookie}>
          <Nav />
          <main id="main" className="flex flex-1 flex-col">{children}</main>
          <Footer />
          <Toaster />
        </Providers>
      </body>
    </html>
  );
}
