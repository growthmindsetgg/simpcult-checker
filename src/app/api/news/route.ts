import { newsAnswer } from "@/lib/news/server";
import { okShared } from "@/lib/points/http";

// No `dynamic = "force-dynamic"`: it would switch off the fetch cache the sources sit in. A GET handler
// runs per request without it.
export const maxDuration = 30;

/** Monad news, market data, the site's own lines and running adverts: the same for everyone, so the CDN keeps it too. */
export async function GET() {
  return okShared(await newsAnswer(), 300);
}
