"use client";
import { useState } from "react";
import Link from "next/link";

type Artisan = { id: string; name: string; district: string; craft: string; phone: string; verified: boolean; verifiedBy?: string };
type Report = { id: string; productId: string; title: string; reason: string; note: string; createdAt: string; live: boolean };
type Flagged = { id: string; artisanId: string; title: string; score: number | null; reason: string };

export default function Admin() {
  const [key, setKey] = useState("");
  const [by, setBy] = useState("");
  const [data, setData] = useState<{ artisans: Artisan[]; flagged: Flagged[]; reports: Report[] } | null>(null);
  const [err, setErr] = useState("");
  const [recovery, setRecovery] = useState<{ id: string; code: string } | null>(null);

  async function load(k = key) {
    setErr("");
    const res = await fetch("/api/admin", { headers: { "x-admin-key": k } });
    if (!res.ok) {
      setData(null);
      setErr("Wrong key");
      return;
    }
    setData(await res.json());
  }
  async function act(action: string, id: string) {
    await fetch("/api/admin", {
      method: "POST",
      headers: { "content-type": "application/json", "x-admin-key": key },
      body: JSON.stringify({ action, id, by: by || "cooperative" }),
    });
    load();
  }

  async function resetToken(id: string) {
    if (!confirm("Only do this after checking the artisan's identity in person. The old phone will stop working. Continue?")) return;
    const res = await fetch("/api/admin", { method: "POST", headers: { "content-type": "application/json", "x-admin-key": key }, body: JSON.stringify({ action: "reset_token", id, by }) });
    if (res.ok) setRecovery({ id, code: (await res.json()).recoveryCode });
  }

  const input = "w-full rounded-xl border border-line bg-white px-4 py-3";
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Cooperative / district officer desk</h1>
      <Link href="/admin/commerce" className="inline-block text-sm font-semibold text-indigo-deep underline">Orders & Complaints desk →</Link>
      {!data ? (
        <form onSubmit={(e) => { e.preventDefault(); load(); }} className="space-y-3">
          <label className="block text-sm font-semibold" htmlFor="k">Admin key</label>
          <input id="k" type="password" className={input} value={key} onChange={(e) => setKey(e.target.value)} />
          {err && <p role="alert" className="text-bad">{err}</p>}
          <button className="min-h-12 rounded-full bg-indigo-deep px-6 font-bold text-white">Open</button>
        </form>
      ) : (
        <>
          <div>
            <label className="block text-sm font-semibold" htmlFor="by">Your name / cooperative (recorded when you verify)</label>
            <input id="by" className={input} value={by} onChange={(e) => setBy(e.target.value)} placeholder="e.g. Lucknow Chikan Cooperative" />
          </div>

          {recovery && (
            <section role="alert" className="rounded-2xl border-2 border-clay bg-white p-4">
              <p className="font-bold">Recovery code for {recovery.id}</p>
              <p className="my-2 break-all rounded-xl bg-sand p-3 font-mono text-lg">{recovery.code}</p>
              <p className="text-sm text-muted">Give this to the artisan now. It is shown once and cannot be looked up again. They enter their ID and this code on the My shop page.</p>
              <button className="mt-2 min-h-11 rounded-full border border-line px-4 font-semibold" onClick={() => setRecovery(null)}>Done</button>
            </section>
          )}

          <section>
            <h2 className="mb-2 text-lg font-bold">Buyer reports ({data.reports.length})</h2>
            <ul className="space-y-2">
              {data.reports.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white p-3">
                  <div>
                    <Link href={`/shop/${r.productId}`} className="font-semibold underline">{r.title}</Link>
                    <div className="text-sm text-muted">{r.reason.replace(/_/g, " ")}{r.note ? ` · "${r.note}"` : ""}</div>
                  </div>
                  <div className="flex gap-2">
                    <button className="min-h-11 rounded-full border border-line px-4 font-semibold" onClick={() => act("dismiss_report", r.id)}>Dismiss</button>
                    {r.live && (
                      <button className="min-h-11 rounded-full bg-bad px-4 font-semibold text-white" onClick={() => act("takedown", r.id)}>Take listing down</button>
                    )}
                  </div>
                </li>
              ))}
              {data.reports.length === 0 && <li className="text-muted">No open reports.</li>}
            </ul>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-bold">Artisans ({data.artisans.length})</h2>
            <ul className="space-y-2">
              {data.artisans.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white p-3">
                  <div>
                    <div className="font-semibold">{a.name} <span className="text-sm text-muted">{a.id}</span></div>
                    <div className="text-sm text-muted">{a.craft} · {a.district} · +{a.phone}</div>
                    {a.verified && <div className="text-sm text-leaf">Verified by {a.verifiedBy}</div>}
                  </div>
                  <button className="min-h-11 rounded-full border border-line px-4 text-sm font-semibold" onClick={() => resetToken(a.id)}>
                    New recovery code
                  </button>
                  <button
                    className={`min-h-11 rounded-full px-4 font-semibold ${a.verified ? "border border-line" : "bg-leaf text-white"}`}
                    onClick={() => act(a.verified ? "unverify_artisan" : "verify_artisan", a.id)}
                  >
                    {a.verified ? "Remove verification" : "Verify identity"}
                  </button>
                </li>
              ))}
              {data.artisans.length === 0 && <li className="text-muted">No artisans yet.</li>}
            </ul>
          </section>

          <section>
            <h2 className="mb-2 text-lg font-bold">Craft checks needing review ({data.flagged.length})</h2>
            <ul className="space-y-2">
              {data.flagged.map((f) => (
                <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white p-3">
                  <div>
                    <Link href={`/shop/${f.id}`} className="font-semibold underline">{f.title}</Link>
                    <div className="text-sm text-muted">Score {f.score ?? "n/a"} · {f.reason}</div>
                  </div>
                  <button className="min-h-11 rounded-full bg-leaf px-4 font-semibold text-white" onClick={() => act("mark_reviewed", f.id)}>
                    Mark reviewed
                  </button>
                </li>
              ))}
              {data.flagged.length === 0 && <li className="text-muted">Nothing to review.</li>}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
