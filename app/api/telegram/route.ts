import { PipelineError, createDraft, publishDraft } from "@/lib/pipeline";
import { json, safeEqual } from "@/lib/server";
import { getStore, isSafeId } from "@/lib/store";
import { answerCallback, downloadFile, sendMessage, telegramEnabled } from "@/lib/telegram";
import type { Artisan } from "@/lib/types";

// Telegram webhook. An artisan connects once (code from the dashboard), then sends a photo + a voice note (or text)
// and gets the listing back with Publish / Cancel buttons. Nothing goes public until they press Publish.
export const maxDuration = 60;

const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_AUDIO = 10 * 1024 * 1024;
const PENDING_TTL_MS = 30 * 60_000;

type TgPhoto = { file_id: string; file_size?: number };
type TgMessage = {
  chat: { id: number; type: string };
  text?: string;
  caption?: string;
  photo?: TgPhoto[];
  voice?: { file_id: string; file_size?: number; duration?: number };
  audio?: { file_id: string; file_size?: number };
};
type TgUpdate = {
  update_id: number;
  message?: TgMessage;
  callback_query?: { id: string; data?: string; message?: { chat: { id: number; type: string } } };
};

const T = {
  welcome: "नमस्ते! मैं आवाज़ दुकान हूँ।\n\nअपनी दुकान जोड़ने के लिए: आवाज़ दुकान ऐप में “डैशबोर्ड” खोलिए, “Telegram जोड़िए” दबाइए और वहाँ मिला कोड यहाँ भेजिए।",
  linked: (n: string) => `✓ ${n}, आपका खाता जुड़ गया।\n\nअब एक फ़ोटो और अपने उत्पाद के बारे में एक आवाज़ संदेश (या लिखकर) भेजिए। मैं दुकान का पन्ना बना दूँगा।`,
  badCode: "यह कोड ग़लत है या पुराना हो गया। ऐप से नया कोड लीजिए।",
  notLinked: "आपका खाता अभी जुड़ा नहीं है। ऐप के डैशबोर्ड से कोड लेकर यहाँ भेजिए।",
  needAudio: "फ़ोटो मिल गई। अब बोलकर बताइए: क्या बनाया है, किस चीज़ से, और कितने रुपये का है। (या लिखकर भेजिए)",
  needPhoto: "विवरण मिल गया। अब उत्पाद की एक फ़ोटो भेजिए।",
  working: "⏳ आपकी दुकान का पन्ना बना रहा हूँ…",
  cancelled: "रद्द कर दिया। नया उत्पाद जोड़ने के लिए फ़ोटो भेजिए।",
  failed: "कुछ गड़बड़ हुई। फिर से फ़ोटो और आवाज़ भेजिए।",
  noSpeech: "आवाज़ समझ नहीं आई। कृपया वही बात लिखकर भेजिए।",
  tooBig: "फ़ाइल बहुत बड़ी है। छोटी फ़ाइल भेजिए।",
};

export async function POST(req: Request) {
  if (!telegramEnabled()) return json({ error: "not_configured" }, 503);
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET!;
  if (!safeEqual(req.headers.get("x-telegram-bot-api-secret-token") ?? "", secret)) return json({ error: "forbidden" }, 403);

  const update = (await req.json().catch(() => null)) as TgUpdate | null;
  if (!update) return json({ ok: true });
  try {
    await handle(update);
  } catch (e) {
    // Always answer 200 so Telegram does not retry the same update forever.
    console.error("[telegram] handler error:", (e as Error).message);
  }
  return json({ ok: true });
}

async function handle(update: TgUpdate) {
  const store = getStore();

  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = cq.message?.chat.id;
    if (!chatId || cq.message?.chat.type !== "private") return;
    const artisan = await store.findArtisanByTelegram("chatId", chatId);
    if (!artisan) return;
    await answerCallback(cq.id).catch(() => {});
    const [action, draftId] = (cq.data ?? "").split(":");
    if (!isSafeId(draftId ?? "")) return;
    if (action === "no") return void (await sendMessage(chatId, T.cancelled));
    if (action === "pub") return void (await publish(artisan, chatId, draftId));
    return;
  }

  const m = update.message;
  if (!m || m.chat.type !== "private") return;
  const chatId = m.chat.id;
  const text = (m.text ?? "").trim();

  // ----- linking -----
  if (text.startsWith("/start")) {
    const code = text.split(/\s+/)[1]?.toUpperCase();
    if (!code) {
      const a = await store.findArtisanByTelegram("chatId", chatId);
      return void (await sendMessage(chatId, a ? T.linked(a.name) : T.welcome));
    }
    const a = await store.findArtisanByTelegram("linkCode", code);
    if (!a || !a.tg?.linkExpires || a.tg.linkExpires < Date.now()) return void (await sendMessage(chatId, T.badCode));
    // A chat can belong to one artisan only.
    const prev = await store.findArtisanByTelegram("chatId", chatId);
    if (prev && prev.id !== a.id) await store.saveArtisan({ ...prev, tg: { ...prev.tg, chatId: undefined, pending: undefined } });
    await store.saveArtisan({ ...a, tg: { chatId, lastUpdateId: update.update_id } });
    return void (await sendMessage(chatId, T.linked(a.name)));
  }

  const artisan = await store.findArtisanByTelegram("chatId", chatId);
  if (!artisan) return void (await sendMessage(chatId, T.notLinked));
  // Telegram can redeliver an update; ignore ones we have already handled.
  if (artisan.tg?.lastUpdateId !== undefined && update.update_id <= artisan.tg.lastUpdateId) return;

  if (text === "/cancel") {
    await save(artisan, update.update_id, undefined);
    return void (await sendMessage(chatId, T.cancelled));
  }
  if (text === "/help") return void (await sendMessage(chatId, T.linked(artisan.name)));

  // ----- collect photo + voice/text -----
  const fresh = artisan.tg?.pending && Date.now() - artisan.tg.pending.at < PENDING_TTL_MS ? artisan.tg.pending : undefined;
  const pending = { ...fresh, at: Date.now() };
  if (m.photo?.length) pending.photoId = m.photo[m.photo.length - 1].file_id; // last = largest size
  if (m.voice) pending.audioId = m.voice.file_id;
  else if (m.audio) pending.audioId = m.audio.file_id;
  const typed = (m.caption ?? (text && !text.startsWith("/") ? text : "")).trim();
  if (typed) pending.text = typed.slice(0, 2000);

  if (!pending.photoId && !pending.audioId && !pending.text) return; // nothing usable (sticker, etc.)
  if (!pending.photoId) {
    await save(artisan, update.update_id, pending);
    return void (await sendMessage(chatId, T.needPhoto));
  }
  if (!pending.audioId && !pending.text) {
    await save(artisan, update.update_id, pending);
    return void (await sendMessage(chatId, T.needAudio));
  }

  // Have everything: claim the pending state first so a redelivery cannot start a second draft.
  await save(artisan, update.update_id, undefined);
  await sendMessage(chatId, T.working);
  try {
    const photo = await downloadFile(pending.photoId, MAX_IMAGE);
    const audio = pending.audioId ? await downloadFile(pending.audioId, MAX_AUDIO) : null;
    const draft = await createDraft(artisan, {
      image: { bytes: photo.bytes, mime: "image/jpeg" },
      // Telegram voice notes are OGG/Opus. Label the upload properly so speech services do not see "application/octet-stream".
      audio: audio ? { blob: new Blob([new Uint8Array(audio.bytes)], { type: "audio/ogg" }), name: audio.path.split("/").pop() || "voice.ogg" } : undefined,
      typed: pending.text,
    });
    const l = draft.listing;
    const cc = draft.craftCheck;
    const lines = [
      `📦 ${l.title_hi}`,
      l.title_en,
      `₹${l.priceInr || "—"}`,
      "",
      l.description_hi.slice(0, 500),
      "",
      cc.flagged ? "⚠️ शिल्प की जाँच बाक़ी है (सहकारी समिति देखेगी)।" : `✓ फ़ोटो आपके शिल्प से मेल खाती है${cc.score !== null ? ` (${cc.score}/100)` : ""}।`,
      l.priceInr > 0 ? "" : "⚠️ कीमत नहीं मिली। प्रकाशित करने से पहले ऐप में कीमत डालिए, या कीमत के साथ फिर से भेजिए।",
      "\nसब ठीक है तो प्रकाशित कीजिए। बदलाव के लिए प्रकाशित करने के बाद दुकान के पन्ने पर “बदलिए” दबाइए।",
    ];
    await sendMessage(chatId, lines.join("\n"), [
      l.priceInr > 0 ? [{ text: "✅ प्रकाशित कीजिए", callback_data: `pub:${draft.draftId}` }] : [],
      [{ text: "❌ रद्द कीजिए", callback_data: `no:${draft.draftId}` }],
    ].filter((row) => row.length > 0));
  } catch (e) {
    const msg = e instanceof PipelineError && e.code === "no_transcript" ? T.noSpeech : (e as Error).message === "file_too_large" ? T.tooBig : T.failed;
    console.error("[telegram] draft failed:", (e as Error).message);
    await sendMessage(chatId, msg);
  }
}

async function publish(artisan: Artisan, chatId: number, draftId: string) {
  const draft = await getStore().getProduct(draftId);
  if (!draft || draft.artisanId !== artisan.id) return void (await sendMessage(chatId, T.failed));
  try {
    const r = await publishDraft(artisan, draftId, draft.listing);
    await sendMessage(
      chatId,
      `🎉 आपकी दुकान तैयार है!\n\n${r.shopUrl}\n\nप्रमाण (QR पेज): ${r.verifyUrl}\nहैंगटैग छापिए: ${r.tagUrl}${r.needsReview ? "\n\n⚠️ शिल्प जाँच जारी है, दुकान पर यह दिखेगा।" : ""}`,
    );
  } catch (e) {
    const code = e instanceof PipelineError ? e.code : "";
    await sendMessage(
      chatId,
      code === "already_published" ? "यह उत्पाद पहले ही प्रकाशित हो चुका है।" : code === "artisan_not_verified" ? "प्रकाशित करने से पहले आपकी सहकारी समिति को आपकी पहचान सत्यापित करनी होगी।" : code === "invalid_listing" ? "कीमत ज़रूरी है। ऐप में कीमत डालकर प्रकाशित कीजिए।" : T.failed,
    );
  }
}

/** Persist pending state and the last handled update id on the artisan record. */
async function save(artisan: Artisan, updateId: number, pending: NonNullable<Artisan["tg"]>["pending"]) {
  await getStore().saveArtisan({ ...artisan, tg: { ...artisan.tg, lastUpdateId: updateId, pending } });
}
