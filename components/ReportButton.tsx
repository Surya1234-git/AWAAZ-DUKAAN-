"use client";
import { useState } from "react";

const REASONS: [string, string][] = [
  ["machine_made", "मशीन से बना लगता है · Looks machine-made"],
  ["photo_not_theirs", "फ़ोटो इनकी नहीं लगती · Photo is not theirs"],
  ["wrong_price", "कीमत ग़लत है · Wrong price"],
  ["fake_artisan", "कारीगर नकली लगता है · Fake artisan"],
  ["other", "कुछ और · Something else"],
];

/** Lets any buyer flag a listing to the cooperative desk. No login needed. */
export default function ReportButton({ productId }: { productId: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("machine_made");
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");

  async function send() {
    setState("busy");
    try {
      const res = await fetch("/api/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ productId, reason, note }) });
      setState(res.ok ? "done" : "error");
    } catch {
      setState("error");
    }
  }

  if (state === "done") return <p role="status" className="text-center text-sm text-leaf">धन्यवाद। सहकारी समिति इसे देखेगी · Thank you, the cooperative will review it.</p>;
  if (!open) {
    return (
      <button className="mx-auto block text-sm text-muted underline" onClick={() => setOpen(true)}>
        ⚑ इस लिस्टिंग की शिकायत करें · Report this listing
      </button>
    );
  }
  return (
    <div className="space-y-3 rounded-2xl border border-line bg-white p-4">
      <p className="font-semibold">क्या दिक़्क़त है? · What is wrong?</p>
      <div className="space-y-2">
        {REASONS.map(([v, l]) => (
          <label key={v} className="flex items-center gap-2 text-sm">
            <input type="radio" name="reason" checked={reason === v} onChange={() => setReason(v)} /> {l}
          </label>
        ))}
      </div>
      <textarea className="w-full rounded-xl border border-line px-3 py-2 text-sm" rows={2} maxLength={300} placeholder="Optional note · वैकल्पिक टिप्पणी" value={note} onChange={(e) => setNote(e.target.value)} />
      {state === "error" && <p role="alert" className="text-sm text-bad">Could not send. Try again later.</p>}
      <div className="flex gap-2">
        <button className="min-h-11 rounded-full bg-bad px-5 font-semibold text-white disabled:opacity-50" disabled={state === "busy"} onClick={send}>भेजिए · Send</button>
        <button className="min-h-11 rounded-full border border-line px-5 font-semibold" onClick={() => setOpen(false)}>रद्द · Cancel</button>
      </div>
    </div>
  );
}
