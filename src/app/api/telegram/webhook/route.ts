import { webhookCallback } from "grammy";
import { bot, botError } from "@/lib/server/telegram";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * Telegram → us. Register once, with the command in the README: it reads the bot's token and the
 * secret from the environment, so neither is typed anywhere.
 * grammy verifies the X-Telegram-Bot-Api-Secret-Token header for us — but only
 * when a secret is configured, so without one we refuse every update.
 */
export async function POST(req: Request) {
  const secretToken = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secretToken) return new Response("unauthorized", { status: 401 });
  if (!process.env.TELEGRAM_BOT_TOKEN) return new Response("bot not configured", { status: 503 });
  try {
    const handler = webhookCallback(bot(), "std/http", {
      secretToken,
      timeoutMilliseconds: 25_000,
    });
    return await handler(req);
  } catch (e) {
    // 500: Telegram sends the update again
    console.error("[tg] update failed:", botError(e));
    return new Response("error", { status: 500 });
  }
}

export async function GET() {
  return new Response("simp cult telegram webhook", { status: 200 });
}
