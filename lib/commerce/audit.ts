// Append-only audit trail with a hash chain per subject (an order id, a complaint id, or admin-YYYY-MM-DD).
// Each entry stores the hash of the one before it, so deleting or editing a past entry is detectable by verifyChain().
// There is deliberately no update or delete function in this module.
import { canonicalize, sha256Hex } from "../crypto.ts";
import type { Db } from "./db.ts";
import type { ActorRef, AuditEntry } from "./types.ts";
import { nowIso } from "./util.ts";

const GENESIS = "0".repeat(64);

export const entryHash = (e: Pick<AuditEntry, "subject" | "seq" | "actorRole" | "actorId" | "actorName" | "action" | "detail" | "createdAt" | "prevHash">): string =>
  sha256Hex(canonicalize({ subject: e.subject, seq: e.seq, actorRole: e.actorRole, actorId: e.actorId ?? null, actorName: e.actorName ?? null, action: e.action, detail: e.detail, createdAt: e.createdAt, prevHash: e.prevHash }));

export const adminSubject = (): string => "admin-" + nowIso().slice(0, 10);

export async function appendAudit(db: Db, subject: string, actor: ActorRef, action: string, detail: Record<string, unknown> = {}): Promise<AuditEntry> {
  for (let attempt = 0; attempt < 60; attempt++) {
    const all = await db.list<AuditEntry>("audit_logs", { subject }, { oldestFirst: true, limit: 2000 });
    const last = all.reduce<AuditEntry | null>((m, e) => (!m || e.seq > m.seq ? e : m), null);
    const seq = (last?.seq ?? 0) + 1; // never skip a number: a gap would look like deletion
    const base = {
      subject, seq, actorRole: actor.role, actorId: actor.id, actorName: actor.name, action, detail,
      createdAt: nowIso(), prevHash: last?.hash ?? GENESIS,
    };
    const entry: AuditEntry = { id: `${subject}_${seq}`, version: 1, ...base, hash: entryHash(base) };
    // The id includes the sequence number, so two writers racing for the same slot cannot both succeed.
    if (await db.insertIfAbsent("audit_logs", entry)) return entry;
    await new Promise((r) => setTimeout(r, 3 + Math.random() * 12));
  }
  throw new Error("could not append audit entry");
}

export type ChainCheck = { ok: boolean; entries: number; brokenAt?: number; reason?: string };

export function verifyChain(entries: AuditEntry[]): ChainCheck {
  const sorted = [...entries].sort((a, b) => a.seq - b.seq);
  let prev = GENESIS;
  let expectedSeq = 1;
  for (const e of sorted) {
    if (e.seq !== expectedSeq) return { ok: false, entries: sorted.length, brokenAt: expectedSeq, reason: "missing entry" };
    if (e.prevHash !== prev) return { ok: false, entries: sorted.length, brokenAt: e.seq, reason: "chain link broken" };
    if (entryHash(e) !== e.hash) return { ok: false, entries: sorted.length, brokenAt: e.seq, reason: "entry was altered" };
    prev = e.hash;
    expectedSeq++;
  }
  return { ok: true, entries: sorted.length };
}

export const listAudit = (db: Db, subject: string): Promise<AuditEntry[]> => db.list<AuditEntry>("audit_logs", { subject }, { oldestFirst: true, limit: 2000 });
