"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

export default function TamperPanel({ id, tampered }: { id: string; tampered: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => (typeof window === "undefined" ? "" : sessionStorage.getItem("awaaz.adminKey") ?? ""));
  const [err, setErr] = useState("");

  async function run(mode: "price" | "photo" | "restore") {
    setBusy(true);
    try {
      setErr("");
      const res = await fetch(`/api/demo/tamper/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-admin-key": key },
        body: JSON.stringify({ mode }),
      });
      if (res.status === 401) return setErr("Wrong or missing admin key.");
      if (!res.ok) return setErr("Demo mode is off on this server.");
      try { sessionStorage.setItem("awaaz.adminKey", key); } catch { /* ignore */ }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const btn = "min-h-11 rounded-full border border-line bg-white px-4 text-sm font-semibold disabled:opacity-50";
  return (
    <section className="rounded-2xl border border-dashed border-warn p-4">
      <h2 className="font-bold text-warn">Live demo: attack this record</h2>
      <p className="mt-1 text-sm text-muted">
        Simulates someone editing the database or swapping the photo without the signing key. Then refresh the proof and watch it fail.
      </p>
      <label className="mt-3 block text-sm font-semibold" htmlFor="tk">Admin key (presenter only)</label>
      <input id="tk" type="password" autoComplete="off" className="mt-1 w-full max-w-xs rounded-xl border border-line bg-white px-3 py-2 text-sm" value={key} onChange={(e) => setKey(e.target.value)} />
      {err && <p role="alert" className="mt-2 text-sm text-bad">{err}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button className={btn} disabled={busy} onClick={() => run("price")}>Raise price ×10</button>
        <button className={btn} disabled={busy} onClick={() => run("photo")}>Alter photo</button>
        <button className={btn} disabled={busy || !tampered} onClick={() => run("restore")}>Restore original</button>
      </div>
    </section>
  );
}
