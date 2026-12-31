// Registers your deployed URL as the Telegram webhook.
//   TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... node scripts/telegram-webhook.mjs https://your-app.vercel.app
// Telegram only calls https URLs, so run this against a deployed (or tunnelled) address, not plain localhost.
const url = process.argv[2];
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
if (!url || !token || !secret) {
  console.error("Usage: TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... node scripts/telegram-webhook.mjs https://your-app");
  process.exit(1);
}
const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: url.replace(/\/$/, "") + "/api/telegram", secret_token: secret, allowed_updates: ["message", "callback_query"] }),
});
console.log(await res.json());
