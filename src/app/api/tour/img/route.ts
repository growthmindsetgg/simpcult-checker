import { NextResponse } from "next/server";
import { clientIp, localLimit } from "@/lib/server/ratelimit";
import { picture, type Picture } from "@/tour/data";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * GET /api/tour/img?id=<picture id>: a picture for the casino tour, same-origin.
 *
 * Why it exists: the tour hangs other people's pictures on its walls (NFT collections, Monad Cards,
 * the founders' X pictures). They aren't ours to copy into the repo, a WebGL texture needs CORS-clean
 * pixels, and a Monad Card is a 6 MB file, far too much for a phone.
 *
 * Not an open proxy: the only input is an id, and it must be one of the fixed list in src/tour/data.ts.
 * No address ever comes from the caller. Redirects are followed by hand, and only between the hosts
 * below. There is a time limit and a byte cap, the bytes must start like a png, jpeg, webp, gif or
 * avif (never SVG, whatever the header says), and what leaves is a small webp we encoded ourselves.
 */

const HOSTS = new Set(["i2c.seadn.io", "gateway.pinata.cloud", "ipfs.filebase.io", "ipfs.io", "unavatar.io", "pbs.twimg.com",
  // the apps' site icons: Google's icon service, which hands over to one of these
  "www.google.com", "t0.gstatic.com", "t1.gstatic.com", "t2.gstatic.com", "t3.gstatic.com"]);
const TIMEOUT_MS = 9000;
const HOPS = 3;
/** without the resizer, a file is only passed on as it is when it's this small */
const RAW_MAX = 2 * 1024 * 1024;

type Img = { body: Uint8Array<ArrayBuffer>; type: string };
const cache = new Map<string, Img & { at: number }>();
const CACHE_MS = 6 * 60 * 60 * 1000;
/**
 * The apps' logos are kept far longer: there are thirty of them, the source behind the site icons
 * answers only 25 requests a day, and a logo hardly ever changes.
 */
const LOGO_MS = 30 * 24 * 60 * 60 * 1000;
const isLogo = (id: string) => id.startsWith("app-");
/** ids that just failed (gone, gateway down): answered from memory for a while */
const misses = new Map<string, number>();
const MISS_MS = 10 * 60 * 1000;
/** one fetch per picture at a time, however many people walk in at once */
const inFlight = new Map<string, Promise<Img | null>>();

/** what the first bytes say the file is, or null for anything we don't read */
function sniff(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  if (ascii(4, 12) === "ftypavif") return "image/avif"; // what OpenSea's picture host answers with, whatever the name ends in
  return null;
}

async function read(url: string, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let at = new URL(url);
  for (let hop = 0; hop <= HOPS; hop++) {
    if (at.protocol !== "https:" || !HOSTS.has(at.hostname)) return null;
    const r = await fetch(at, { redirect: "manual", signal, cache: "no-store" });
    if (r.status >= 300 && r.status < 400) {
      const to = r.headers.get("location");
      await r.body?.cancel();
      if (!to) return null;
      at = new URL(to, at);
      continue;
    }
    if (!r.ok || !r.body || Number(r.headers.get("content-length") ?? 0) > max) {
      await r.body?.cancel();
      return null;
    }
    const reader = r.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    const body = new Uint8Array(size);
    let o = 0;
    for (const c of chunks) {
      body.set(c, o);
      o += c.byteLength;
    }
    return body;
  }
  return null;
}

/** a small webp of it; when the resizer isn't there (it comes with Next), the file itself if it's small */
async function shrink(body: Uint8Array<ArrayBuffer>, type: string, width: number): Promise<Img | null> {
  try {
    const { default: sharp } = await import("sharp");
    const out = await sharp(body, { limitInputPixels: 5000 * 5000, animated: false })
      .rotate()
      .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 84 })
      .toBuffer();
    return { body: new Uint8Array(out), type: "image/webp" };
  } catch {
    return body.byteLength <= RAW_MAX && type !== "image/avif" ? { body, type } : null;
  }
}

async function load(p: Picture): Promise<Img | null> {
  for (const url of p.urls) {
    try {
      const body = await read(url, p.max);
      const type = body && sniff(body);
      const img = type ? await shrink(body, type, p.width) : null;
      if (img) return img;
    } catch {
      /* the next address */
    }
  }
  return null;
}

const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: { "cache-control": "no-store" } });
/**
 * No picture to be had: an empty answer, so the tour keeps its own stand-in and the browser logs no error.
 * Kept briefly at the edge too, so a page full of retries never reaches the gateways.
 */
const nothing = () => new NextResponse(null, { status: 204, headers: { "cache-control": "public, s-maxage=300" } });

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  const p = picture(id);
  if (!id || !p) return fail(400, "bad id");

  let img: Img | null | undefined = cache.get(id);
  if (img && Date.now() - (img as Img & { at: number }).at > (isLogo(id) ? LOGO_MS : CACHE_MS)) img = undefined;
  if (!img) {
    if (Date.now() - (misses.get(id) ?? 0) < MISS_MS) return nothing();
    if (!localLimit("tour-img", clientIp(req), 120, 60)) return fail(429, "slow down");
    let job = inFlight.get(id);
    if (!job) {
      job = load(p).finally(() => inFlight.delete(id));
      inFlight.set(id, job);
    }
    img = await job;
    if (!img) {
      misses.set(id, Date.now());
      return nothing();
    }
    // the list is fixed and short, so neither map can grow past it
    cache.set(id, { ...img, at: Date.now() });
    misses.delete(id);
  }
  return new NextResponse(new Blob([img.body], { type: img.type }), {
    headers: {
      "content-type": img.type,
      "content-length": String(img.body.byteLength),
      "cache-control": isLogo(id) ? "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000" : "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
