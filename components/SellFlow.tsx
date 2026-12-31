"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLang } from "./LangProvider";
import { CRAFT_SUGGESTIONS, suggestCraft } from "@/lib/crafts";
import { shrinkImage } from "@/lib/image";
import { COACH_TEXT, coachFile, type CoachIssue } from "@/lib/photoCoach";
import { addJob, listDrafts, listJobs, removeDraft, removeJob, saveDraft, type DraftItem, type Job } from "@/lib/offline";

type Profile = { id: string; token: string; name: string; district: string; craft: string; phone: string };
type Listing = DraftItem["listing"];
type Step = "record" | "working" | "review" | "done";

const MAX_SECONDS = 30;
const PROFILE_KEY = "awaaz.profile";

const field = "w-full rounded-xl border border-line bg-white px-4 py-3 text-lg";
const label = "mb-1 block text-sm font-semibold";
const primaryBtn =
  "inline-flex min-h-14 w-full items-center justify-center rounded-full bg-clay px-6 text-lg font-bold text-white disabled:opacity-50 hover:bg-clay-dark";
const ghostBtn = "inline-flex min-h-12 items-center justify-center rounded-full border border-line bg-white px-5 font-semibold";

/** Reads text aloud in Hindi using the phone's built-in voice (no network or API key needed). */
function speak(text: string) {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "hi-IN";
    const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith("hi"));
    if (voice) u.voice = voice;
    synth.speak(u);
  } catch {
    /* speech not available on this device */
  }
}

function authHeaders(p: Profile): HeadersInit {
  return { "x-artisan-id": p.id, "x-artisan-token": p.token };
}

export default function SellFlow() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(PROFILE_KEY);
      if (raw) setProfile(JSON.parse(raw));
    } catch {
      /* storage blocked: user will re-register */
    }
    setReady(true);
  }, []);

  if (!ready) return null;
  if (!profile) {
    return (
      <Register
        onDone={(p) => {
          try {
            localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
          } catch {
            /* ignore */
          }
          setProfile(p);
        }}
      />
    );
  }
  return (
    <Studio
      profile={profile}
      onLogout={() => {
        try {
          localStorage.removeItem(PROFILE_KEY);
        } catch {
          /* ignore */
        }
        setProfile(null);
      }}
    />
  );
}

/* ---------------------------------- Register ---------------------------------- */

function Register({ onDone }: { onDone: (p: Profile) => void }) {
  const { t, lang } = useLang();
  const [f, setF] = useState({ name: "", district: "", craft: "", phone: "" });
  const [otherDistrict, setOtherDistrict] = useState(false);
  const [otherCraft, setOtherCraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const suggestion = useMemo(() => suggestCraft(f.district), [f.district]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.district.trim() || !f.craft.trim()) return setErr(t("pick_both"));
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/artisans", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(f),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error === "bad_phone" ? "Phone: 10 digits" : t("error_generic"));
        return;
      }
      onDone({ id: data.artisan.id, token: data.token, name: data.artisan.name, district: data.artisan.district, craft: data.artisan.craft, phone: data.artisan.phone });
    } catch {
      setErr(t("error_generic"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <h1 className="text-2xl font-bold">{t("register_title")}</h1>
      <p className="text-sm text-muted">{t("register_note")}</p>
      <details className="rounded-xl border border-line bg-white px-3 py-2 text-sm">
        <summary className="min-h-8 cursor-pointer font-semibold text-indigo-deep">{t("privacy_title")}</summary>
        <p className="mt-2 text-muted">{t("privacy_note")}</p>
      </details>
      <div>
        <label className={label} htmlFor="name">{t("name")}</label>
        <input id="name" className={field} required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" />
      </div>
      <fieldset>
        <legend className={label}>{t("district")}</legend>
        <div className="flex flex-wrap gap-2">
          {CRAFT_SUGGESTIONS.map((c) => {
            const on = !otherDistrict && f.district === c.district;
            return (
              <button key={c.district} type="button" aria-pressed={on} onClick={() => { setOtherDistrict(false); setF({ ...f, district: c.district, craft: otherCraft ? f.craft : c.craft }); }}
                className={`min-h-12 rounded-full border px-4 font-semibold ${on ? "border-clay bg-clay text-white" : "border-line bg-white"}`}>
                {lang === "hi" ? c.district_hi : c.district}
              </button>
            );
          })}
          <button type="button" aria-pressed={otherDistrict} onClick={() => { setOtherDistrict(true); setF({ ...f, district: "" }); }}
            className={`min-h-12 rounded-full border px-4 font-semibold ${otherDistrict ? "border-clay bg-clay text-white" : "border-line bg-white"}`}>
            {t("other")}
          </button>
        </div>
        {otherDistrict && <input aria-label={t("district")} className={field + " mt-2"} required maxLength={60} value={f.district} onChange={(e) => setF({ ...f, district: e.target.value })} />}
      </fieldset>
      <fieldset>
        <legend className={label}>{t("craft")}</legend>
        <div className="flex flex-wrap gap-2">
          {CRAFT_SUGGESTIONS.map((c) => {
            const on = !otherCraft && f.craft === c.craft;
            return (
              <button key={c.craft} type="button" aria-pressed={on} onClick={() => { setOtherCraft(false); setF({ ...f, craft: c.craft }); }}
                className={`min-h-12 rounded-full border px-4 text-left font-semibold ${on ? "border-clay bg-clay text-white" : "border-line bg-white"}`}>
                {lang === "hi" ? c.craft_hi : c.craft}
              </button>
            );
          })}
          <button type="button" aria-pressed={otherCraft} onClick={() => { setOtherCraft(true); setF({ ...f, craft: "" }); }}
            className={`min-h-12 rounded-full border px-4 font-semibold ${otherCraft ? "border-clay bg-clay text-white" : "border-line bg-white"}`}>
            {t("other")}
          </button>
        </div>
        {otherCraft && <input aria-label={t("craft")} className={field + " mt-2"} required maxLength={80} value={f.craft} onChange={(e) => setF({ ...f, craft: e.target.value })} />}
        {!otherCraft && suggestion && f.craft !== suggestion.craft && <p className="mt-2 text-sm text-muted">{lang === "hi" ? suggestion.craft_hi : suggestion.craft}?</p>}
      </fieldset>
      <div>
        <label className={label} htmlFor="phone">{t("phone")}</label>
        <input id="phone" className={field} required inputMode="tel" placeholder="98XXXXXXXX" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} autoComplete="tel" />
      </div>
      {err && <p role="alert" className="rounded-xl bg-bad-soft p-3 text-bad">{err}</p>}
      <button className={primaryBtn} disabled={busy}>{t("save_profile")}</button>
    </form>
  );
}

/* ---------------------------------- Studio ---------------------------------- */

function Studio({ profile, onLogout }: { profile: Profile; onLogout: () => void }) {
  const { t, lang } = useLang();
  const [step, setStep] = useState<Step>("record");
  const [audio, setAudio] = useState<Blob | null>(null);
  const [audioExt, setAudioExt] = useState("webm");
  const [image, setImage] = useState<Blob | null>(null);
  const [imageUrl, setImageUrl] = useState<string>("");
  const [audioUrl, setAudioUrl] = useState<string>("");
  const [text, setText] = useState("");
  const [showType, setShowType] = useState(false);
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [coachIssues, setCoachIssues] = useState<CoachIssue[]>([]);
  const [draft, setDraft] = useState<DraftItem | null>(null);
  const [edit, setEdit] = useState<Listing | null>(null);
  const [result, setResult] = useState<{ shopUrl: string; verifyUrl: string; storefrontUrl: string; tagUrl?: string } | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [drafts, setDrafts] = useState<DraftItem[]>([]);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const recRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const syncing = useRef(false);

  const refreshLists = useCallback(async () => {
    setJobs(await listJobs());
    setDrafts(await listDrafts());
  }, []);

  /* ---- image preview URL lifecycle ---- */
  useEffect(() => {
    if (!image) return setImageUrl("");
    const u = URL.createObjectURL(image);
    setImageUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [image]);

  useEffect(() => {
    if (!audio) return setAudioUrl("");
    const u = URL.createObjectURL(audio);
    setAudioUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [audio]);

  /* ---- send one job to the server ---- */
  const sendJob = useCallback(
    async (job: Pick<Job, "audio" | "image" | "text">, ext = "webm"): Promise<DraftItem> => {
      const fd = new FormData();
      fd.append("image", job.image, "photo.jpg");
      if (job.audio) fd.append("audio", job.audio, `voice.${ext}`);
      if (job.text) fd.append("text", job.text);
      const res = await fetch("/api/draft", { method: "POST", headers: authHeaders(profile), body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const e = new Error(data.error || "draft_failed") as Error & { code?: string };
        e.code = data.error;
        throw e;
      }
      const d: DraftItem = {
        draftId: data.draftId,
        transcript: data.transcript,
        listing: data.listing,
        craftCheck: data.craftCheck,
        image: job.image,
        createdAt: Date.now(),
      };
      await saveDraft(d);
      return d;
    },
    [profile],
  );

  /* ---- background sync of queued jobs when back online ---- */
  const syncQueue = useCallback(async () => {
    if (syncing.current || !navigator.onLine) return;
    syncing.current = true;
    try {
      for (const job of await listJobs()) {
        try {
          await sendJob(job);
          await removeJob(job.id);
        } catch (e) {
          // Server said no (not a network problem): drop it so it doesn't retry forever.
          if ((e as { code?: string }).code) await removeJob(job.id);
          else break;
        }
      }
    } finally {
      syncing.current = false;
      refreshLists();
    }
  }, [sendJob, refreshLists]);

  useEffect(() => {
    refreshLists().then(syncQueue);
    window.addEventListener("online", syncQueue);
    return () => window.removeEventListener("online", syncQueue);
  }, [refreshLists, syncQueue]);

  /* ---- recording ---- */
  async function startRec() {
    setErr("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((m) => MediaRecorder.isTypeSupported(m));
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      rec.ondataavailable = (e) => e.data.size && chunksRef.current.push(e.data);
      rec.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const type = rec.mimeType || "audio/webm";
        setAudioExt(type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm");
        setAudio(new Blob(chunksRef.current, { type }));
      };
      rec.start();
      recRef.current = rec;
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= MAX_SECONDS) stopRec();
          return s + 1;
        });
      }, 1000);
    } catch {
      setErr(t("mic_denied"));
      setShowType(true);
    }
  }
  function stopRec() {
    if (timerRef.current) clearInterval(timerRef.current);
    if (recRef.current && recRef.current.state !== "inactive") recRef.current.stop();
    setRecording(false);
  }
  useEffect(() => () => stopRec(), []); // eslint-disable-line react-hooks/exhaustive-deps

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setCoachIssues(await coachFile(file)); // advice only; the artisan can still use the photo
    setImage(await shrinkImage(file));
  }

  function resetAll() {
    setAudio(null);
    setImage(null);
    setText("");
    setShowType(false);
    setDraft(null);
    setEdit(null);
    setResult(null);
    setCoachIssues([]);
    setErr("");
    setMsg("");
    setStep("record");
  }

  /* ---- build the listing ---- */
  async function build() {
    if (!image || (!audio && !text.trim())) {
      setErr(t("need_input"));
      return;
    }
    setErr("");
    setStep("working");
    const job = { audio, image, text: text.trim() };
    try {
      if (!navigator.onLine) throw new TypeError("offline");
      const d = await sendJob(job, audioExt);
      openDraft(d);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code) {
        setStep("record");
        setErr(code === "no_transcript" ? t("no_speech_service") : t("error_generic"));
        if (code === "no_transcript") setShowType(true);
        return;
      }
      // Network failure: keep everything on the phone and upload later.
      await addJob({ id: crypto.randomUUID(), audio, image, text: text.trim(), createdAt: Date.now() });
      await refreshLists();
      resetAll();
      setMsg(t("offline_saved"));
    }
  }

  function openDraft(d: DraftItem) {
    setDraft(d);
    setEdit(d.listing);
    setImage(d.image);
    setStep("review");
    setErr("");
    setMsg("");
    refreshLists();
  }

  async function publish() {
    if (!draft || !edit) return;
    if (!(edit.priceInr > 0)) {
      setErr(t("price_needed"));
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const res = await fetch("/api/publish", {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders(profile) },
        body: JSON.stringify({ draftId: draft.draftId, listing: edit }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(data.error === "artisan_not_verified" ? "Your cooperative must verify you before you can publish." : t("error_generic"));
        return;
      }
      await removeDraft(draft.draftId);
      setResult(data);
      setStep("done");
      refreshLists();
    } catch {
      setErr(t("error_generic"));
    } finally {
      setBusy(false);
    }
  }

  const setField = (k: keyof Listing, v: string) =>
    setEdit((e) => (e ? { ...e, [k]: k === "priceInr" ? Math.max(0, Math.round(Number(v) || 0)) : v } : e));

  /* ---------------------------------- views ---------------------------------- */

  if (step === "working") {
    return (
      <div className="flex flex-col items-center gap-4 py-20 text-center" role="status" aria-live="polite">
        <div className="h-14 w-14 animate-spin rounded-full border-4 border-sand border-t-clay motion-reduce:animate-none" />
        <p className="text-xl font-semibold">{t("working")}</p>
      </div>
    );
  }

  if (step === "done" && result) {
    const wa = `https://wa.me/?text=${encodeURIComponent(`${edit?.title_hi ?? ""} · ₹${edit?.priceInr ?? ""}\n${result.shopUrl}`)}`;
    return (
      <div className="space-y-5 text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-leaf-soft text-3xl text-leaf" aria-hidden>✓</div>
        <h1 className="text-3xl font-bold">{t("done_title")}</h1>
        <p className="break-all rounded-xl bg-sand p-3 text-sm">{result.shopUrl}</p>
        <div className="grid gap-3">
          <a className={primaryBtn} href={result.shopUrl}>{t("open_shop")}</a>
          <a className={ghostBtn} href={wa} target="_blank" rel="noreferrer">{t("share_wa")}</a>
          <button
            className={ghostBtn}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(result.shopUrl);
                setCopied(true);
              } catch {
                /* clipboard blocked */
              }
            }}
          >
            {copied ? t("copied") : t("copy_link")}
          </button>
          {result.tagUrl && <a className={ghostBtn} href={result.tagUrl}>🏷 हैंगटैग छापिए · Print hangtag</a>}
          <a className={ghostBtn} href="/dashboard">मेरी दुकान · Dashboard</a>
          <button className={ghostBtn} onClick={resetAll}>{t("another")}</button>
        </div>
      </div>
    );
  }

  if (step === "review" && draft && edit) {
    const cc = draft.craftCheck;
    return (
      <div className="space-y-5">
        <h1 className="text-2xl font-bold">{t("review_title")}</h1>
        <p className="text-sm text-muted">{t("review_note")}</p>
        {imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt="" className="max-h-72 w-full rounded-2xl object-cover" />
        )}
        {cc.mode === "skipped" ? (
          <div className="rounded-xl bg-sand p-3 text-sm text-ink" role="status" data-testid="no-ai-banner">
            <strong>{t("no_ai_title")}</strong>
            <div className="mt-1">{t("no_ai_note")}</div>
          </div>
        ) : (
          <div className={`rounded-xl p-3 text-sm ${cc.flagged ? "bg-warn-soft text-warn" : "bg-leaf-soft text-leaf"}`} role="status">
            <strong>{cc.flagged ? t("craft_flag") : t("craft_ok")}</strong>
            {cc.score !== null && <span> · {cc.score}/100</span>}
            {cc.reason && <div className="mt-1 opacity-90">{cc.reason}</div>}
          </div>
        )}
        <button
          type="button"
          className={ghostBtn + " w-full"}
          onClick={() => speak(`${edit.title_hi}. ${edit.description_hi}. कीमत ${edit.priceInr} रुपये`)}
        >
          🔊 {t("read_aloud")}
        </button>
        <details className="rounded-xl border border-line bg-white p-3">
          <summary className="cursor-pointer font-semibold">{t("heard")}</summary>
          <p className="mt-2 whitespace-pre-wrap text-sm">{draft.transcript}</p>
        </details>
        {(
          [
            ["title_hi", "title_hi", 1],
            ["title_en", "title_en", 1],
            ["description_hi", "desc_hi", 5],
            ["description_en", "desc_en", 5],
          ] as const
        ).map(([k, lk, rows]) => (
          <div key={k}>
            <label className={label} htmlFor={k}>{t(lk)}</label>
            {rows === 1 ? (
              <input id={k} className={field} maxLength={120} value={edit[k]} onChange={(e) => setField(k, e.target.value)} />
            ) : (
              <textarea id={k} className={field} rows={rows} maxLength={1200} value={edit[k]} onChange={(e) => setField(k, e.target.value)} />
            )}
          </div>
        ))}
        <div>
          <label className={label} htmlFor="price">{t("price")}</label>
          {!(edit.priceInr > 0) && (
            <div role="alert" data-testid="price-missing" className="mb-2 rounded-xl border-2 border-clay bg-white p-3 text-sm">
              <strong className="block text-base">{t("price_missing_q")}</strong>
              <span className="text-muted">{t("price_missing_note")}</span>
            </div>
          )}
          <input id="price" className={field} inputMode="numeric" value={edit.priceInr || ""} onChange={(e) => setField("priceInr", e.target.value)} />
        </div>
        {err && <p role="alert" className="rounded-xl bg-bad-soft p-3 text-bad">{err}</p>}
        <button className={primaryBtn} onClick={publish} disabled={busy}>{busy ? t("publishing") : t("publish")}</button>
        <button className={ghostBtn + " w-full"} onClick={resetAll}>{t("re_record")}</button>
      </div>
    );
  }

  // step === "record"
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{t("hello")}, {profile.name}</h1>
        <button className="text-sm text-muted underline" onClick={onLogout}>↺</button>
      </div>

      {msg && <p role="status" className="rounded-xl bg-leaf-soft p-3 text-leaf">{msg}</p>}

      {(jobs.length > 0 || drafts.length > 0) && (
        <div className="space-y-2 rounded-2xl border border-line bg-white p-3">
          {jobs.length > 0 && (
            <div className="flex items-center justify-between gap-2 text-sm">
              <span>{t("waiting_upload")}: <strong>{jobs.length}</strong></span>
              <button className="rounded-full bg-sand px-4 py-2 font-semibold" onClick={syncQueue}>{t("sync_now")}</button>
            </div>
          )}
          {drafts.map((d) => (
            <div key={d.draftId} className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate">{t("ready_review")}: {lang === "hi" ? d.listing.title_hi : d.listing.title_en}</span>
              <button className="rounded-full bg-clay px-4 py-2 font-semibold text-white" onClick={() => openDraft(d)}>{t("open")}</button>
            </div>
          ))}
        </div>
      )}

      <section aria-labelledby="s1" className="rounded-3xl bg-sand p-5 text-center">
        <h2 id="s1" className="text-lg font-bold">{t("step1")}</h2>
        <p className="mt-1 text-sm text-muted">{t("record_hint")}</p>
        <button
          onClick={recording ? stopRec : startRec}
          aria-label={recording ? t("tap_to_stop") : t("tap_to_record")}
          className={`mx-auto mt-4 flex h-28 w-28 items-center justify-center rounded-full text-5xl text-white ${recording ? "recording bg-bad" : "bg-clay"}`}
        >
          {recording ? "■" : "🎤"}
        </button>
        <p className="mt-3 font-semibold" aria-live="polite">
          {recording ? `${mm}:${ss} / 00:${MAX_SECONDS} · ${t("tap_to_stop")}` : audio ? `✓ ${t("recorded")}` : t("tap_to_record")}
        </p>
        {audio && !recording && (
          <div className="mt-2 flex flex-col items-center gap-2">
            {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
            <audio controls src={audioUrl} className="w-full max-w-xs" />
            <button className="text-sm underline" onClick={() => setAudio(null)}>{t("re_record")}</button>
          </div>
        )}
        <button className="mt-3 text-sm underline" onClick={() => setShowType((s) => !s)}>{t("or_type")}</button>
        {showType && (
          <textarea className={field + " mt-2 text-left"} rows={4} maxLength={2000} placeholder={t("type_placeholder")} value={text} onChange={(e) => setText(e.target.value)} />
        )}
      </section>

      <section aria-labelledby="s2" className="rounded-3xl bg-sand p-5 text-center">
        <h2 id="s2" className="text-lg font-bold">{t("step2")}</h2>
        {imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt="" className="mx-auto mt-3 max-h-60 rounded-2xl object-cover" />
        )}
        {imageUrl && coachIssues.length > 0 && (
          <ul role="status" data-testid="photo-coach" className="mt-3 space-y-1 rounded-xl bg-warn-soft p-3 text-left text-sm text-warn">
            {coachIssues.map((c) => (
              <li key={c}>📷 {lang === "hi" ? COACH_TEXT[c].hi : COACH_TEXT[c].en}</li>
            ))}
            <li className="font-semibold">{lang === "hi" ? "नीचे “फ़ोटो बदलिए” दबाकर फिर से खींचिए, या यही रखिए।" : "Tap “Change photo” below to retake, or keep this one."}</li>
          </ul>
        )}
        <label className={`${ghostBtn} mt-3 cursor-pointer`}>
          📷 {image ? t("change_photo") : t("add_photo")}
          <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => pickPhoto(e.target.files?.[0])} />
        </label>
      </section>

      {err && <p role="alert" className="rounded-xl bg-bad-soft p-3 text-bad">{err}</p>}
      <button className={primaryBtn} onClick={build} disabled={recording || !image || (!audio && !text.trim())}>
        {t("step3")}
      </button>
    </div>
  );
}
