// Minimal Telegram Bot API client. TELEGRAM_API_BASE exists only so tests can point it at a local mock.
const base = () => (process.env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/$/, "");
const token = () => process.env.TELEGRAM_BOT_TOKEN || "";

/** Bot is usable only with a token AND a webhook secret, so nobody can forge updates. */
export const telegramEnabled = (): boolean => Boolean(token() && process.env.TELEGRAM_WEBHOOK_SECRET);

async function call<T>(method: string, body: unknown): Promise<T> {
  const res = await fetch(`${base()}/bot${token()}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
  if (!res.ok || !data.ok) throw new Error(`telegram ${method}: ${data.description ?? res.status}`);
  return data.result as T;
}

export type InlineButton = { text: string; callback_data?: string; url?: string };

export const sendMessage = (chatId: number, text: string, buttons?: InlineButton[][]) =>
  call("sendMessage", {
    chat_id: chatId,
    text: text.slice(0, 4000),
    disable_web_page_preview: true,
    ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });

export const answerCallback = (id: string, text?: string) => call("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) });

/** Downloads a file the user sent to the bot. Telegram allows up to 20 MB through the Bot API. */
export async function downloadFile(fileId: string, maxBytes: number): Promise<{ bytes: Buffer; path: string }> {
  const info = await call<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId });
  if (!info.file_path) throw new Error("telegram getFile: no file_path");
  if (info.file_size && info.file_size > maxBytes) throw new Error("file_too_large");
  const res = await fetch(`${base()}/file/bot${token()}/${info.file_path}`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`telegram download ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > maxBytes) throw new Error("file_too_large");
  return { bytes, path: info.file_path };
}

export const randomCode = (): string => {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no look-alike characters
  let out = "";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
};
