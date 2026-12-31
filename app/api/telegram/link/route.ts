import { getStore } from "@/lib/store";
import { json, rateLimited, requireArtisan } from "@/lib/server";
import { randomCode, telegramEnabled } from "@/lib/telegram";

// Artisan asks for a one-time code, then sends "/start CODE" to the bot (or taps the deep link) to connect their chat.
export async function POST(req: Request) {
  if (!telegramEnabled()) return json({ error: "not_configured" }, 503);
  const artisan = await requireArtisan(req);
  if (artisan instanceof Response) return artisan;
  if (await rateLimited("tglink:" + artisan.id, 10, 60 * 60_000)) return json({ error: "rate_limited" }, 429);
  const code = randomCode();
  await getStore().saveArtisan({ ...artisan, tg: { ...artisan.tg, linkCode: code, linkExpires: Date.now() + 15 * 60_000 } });
  const bot = process.env.TELEGRAM_BOT_USERNAME;
  return json({ code, expiresInMinutes: 15, deepLink: bot ? `https://t.me/${bot}?start=${code}` : null });
}

// Disconnect the bot from this artisan.
export async function DELETE(req: Request) {
  const artisan = await requireArtisan(req);
  if (artisan instanceof Response) return artisan;
  await getStore().saveArtisan({ ...artisan, tg: undefined });
  return json({ ok: true });
}
