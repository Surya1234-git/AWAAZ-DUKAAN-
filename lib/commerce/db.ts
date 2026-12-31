// Persistence for the commerce layer: local JSON files (dev) or Supabase (production), same interface.
// Follows the project's existing pattern (promoted columns + jsonb `data`) and adds what money needs:
//   * optimistic concurrency (`version`), so two writers cannot both win;
//   * insertIfAbsent, so a repeated payment/courier callback cannot create a second record;
//   * batch(), several writes that succeed or fail together.
import fs from "node:fs/promises";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DATA_DIR } from "../keys.ts";
import type { Base } from "./types.ts";
import { CommerceError } from "./util.ts";

/** data field -> SQL column, for the fields we filter on. Only these can be used in list(). */
export const SPEC = {
  buyers: {},
  seller_settings: {},
  product_settings: {},
  orders: { buyerId: "buyer_id", artisanId: "artisan_id", status: "status", paymentStatus: "payment_status" },
  order_history: { orderId: "order_id" },
  payments: { orderId: "order_id", status: "status", gatewayRef: "gateway_ref" },
  refunds: { orderId: "order_id", status: "status" },
  settlements: { orderId: "order_id", artisanId: "artisan_id", status: "status" },
  shipments: { orderId: "order_id", artisanId: "artisan_id", awb: "awb", status: "status" },
  tracking_events: { orderId: "order_id", shipmentId: "shipment_id" },
  complaints: { orderId: "order_id", buyerId: "buyer_id", artisanId: "artisan_id", status: "status" },
  complaint_messages: { complaintId: "complaint_id" },
  complaint_evidence: { complaintId: "complaint_id" },
  complaint_resolutions: { complaintId: "complaint_id" },
  notifications: { recipientType: "recipient_type", recipientId: "recipient_id" },
  audit_logs: { subject: "subject" },
  dedupe: {},
} as const satisfies Record<string, Record<string, string>>;

export type Coll = keyof typeof SPEC;
export type Where = Record<string, string | number | boolean>;
export type Doc = Base & Record<string, unknown>;
export type Op =
  | { kind: "insert"; coll: Coll; doc: Doc }
  | { kind: "cas"; coll: Coll; doc: Doc; expected: number };

export interface Db {
  kind: "local" | "supabase";
  get<T extends Base>(coll: Coll, id: string): Promise<T | null>;
  list<T extends Base>(coll: Coll, where?: Where, opts?: { limit?: number; oldestFirst?: boolean }): Promise<T[]>;
  /** Inserts only if the id is new. Returns false (and writes nothing) when it already exists. */
  insertIfAbsent(coll: Coll, doc: Doc): Promise<boolean>;
  /** All-or-nothing. A `cas` fails with CommerceError("conflict") if the stored version is not `expected`. */
  batch(ops: Op[]): Promise<void>;
  putBlob(ns: string, id: string, bytes: Uint8Array, mime: string): Promise<void>;
  getBlob(ns: string, id: string): Promise<{ bytes: Buffer; mime: string } | null>;
}

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
export const isDbId = (id: string): boolean => ID_RE.test(id);
const checkId = (id: string) => {
  if (!ID_RE.test(id)) throw new CommerceError("bad_id", 400);
};
const colsOf = (coll: Coll, doc: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [field, col] of Object.entries(SPEC[coll] as Record<string, string>)) out[col] = doc[field] ?? null;
  return out;
};
const checkWhere = (coll: Coll, where: Where) => {
  for (const k of Object.keys(where)) if (!(k in SPEC[coll])) throw new Error(`cannot filter ${coll} by "${k}" (not an indexed field)`);
};

/* ------------------------------ local files ------------------------------ */
let chain: Promise<void> = Promise.resolve();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createLocalDb(dir?: string): Db {
  const root = () => path.join(dir ?? process.env.DATA_DIR ?? DATA_DIR, "commerce");
  const file = (c: Coll, id: string) => path.join(root(), c, id + ".json");

  async function withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = chain;
    let release!: () => void;
    chain = new Promise<void>((r) => (release = r));
    await prev;
    const lock = path.join(root(), ".lock");
    try {
      await fs.mkdir(root(), { recursive: true });
      const start = Date.now();
      for (;;) {
        try {
          await fs.mkdir(lock);
          break;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
          const st = await fs.stat(lock).catch(() => null);
          if (st && Date.now() - st.mtimeMs > 15_000) await fs.rm(lock, { recursive: true, force: true });
          else if (Date.now() - start > 8000) throw new CommerceError("busy", 503, "storage is busy, try again");
          else await sleep(10 + Math.random() * 20);
        }
      }
      try {
        return await fn();
      } finally {
        await fs.rm(lock, { recursive: true, force: true });
      }
    } finally {
      release();
    }
  }

  const read = async <T>(c: Coll, id: string): Promise<T | null> => {
    try {
      return JSON.parse(await fs.readFile(file(c, id), "utf8")) as T;
    } catch {
      return null;
    }
  };
  const write = async (c: Coll, doc: Base) => {
    const f = file(c, doc.id);
    await fs.mkdir(path.dirname(f), { recursive: true });
    const tmp = f + "." + process.pid + "." + Math.random().toString(36).slice(2) + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(doc));
    await fs.rename(tmp, f);
  };

  return {
    kind: "local",
    async get(c, id) {
      checkId(id);
      return read(c, id);
    },
    async list<T extends Base>(c: Coll, where: Where = {}, opts: { limit?: number; oldestFirst?: boolean } = {}) {
      checkWhere(c, where);
      let names: string[] = [];
      try {
        names = (await fs.readdir(path.join(root(), c))).filter((n) => n.endsWith(".json"));
      } catch {
        return [];
      }
      const loaded: (T | null)[] = await Promise.all(names.map((n) => read<T>(c, n.slice(0, -5))));
      const docs: T[] = [];
      for (const d of loaded) if (d) docs.push(d);
      const rows = docs.filter((d) => Object.entries(where).every(([k, v]) => (d as unknown as Record<string, unknown>)[k] === v));
      rows.sort((a, b) => (opts.oldestFirst ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)) || a.id.localeCompare(b.id));
      return rows.slice(0, Math.min(opts.limit ?? 500, 2000));
    },
    async insertIfAbsent(c, doc) {
      checkId(doc.id);
      return withLock(async () => {
        if (await read(c, doc.id)) return false;
        await write(c, { ...doc, version: 1 });
        return true;
      });
    },
    async batch(ops) {
      for (const o of ops) checkId(o.doc.id);
      await withLock(async () => {
        for (const o of ops) {
          const cur = await read<Base>(o.coll, o.doc.id);
          if (o.kind === "insert" && cur) throw new CommerceError("conflict", 409, `${o.coll}/${o.doc.id} already exists`);
          if (o.kind === "cas" && (!cur || cur.version !== o.expected)) throw new CommerceError("conflict", 409, `${o.coll}/${o.doc.id} changed`);
        }
        for (const o of ops) await write(o.coll, { ...o.doc, version: o.kind === "insert" ? 1 : o.expected + 1 });
      });
    },
    async putBlob(ns, id, bytes, mime) {
      checkId(id);
      checkId(ns);
      const d = path.join(root(), "blobs", ns);
      await fs.mkdir(d, { recursive: true });
      await fs.writeFile(path.join(d, id), bytes);
      await fs.writeFile(path.join(d, id + ".mime"), mime);
    },
    async getBlob(ns, id) {
      checkId(id);
      checkId(ns);
      const d = path.join(root(), "blobs", ns);
      try {
        const [bytes, mime] = await Promise.all([fs.readFile(path.join(d, id)), fs.readFile(path.join(d, id + ".mime"), "utf8")]);
        return { bytes, mime };
      } catch {
        return null;
      }
    },
  };
}

/* ------------------------------ Supabase ------------------------------ */
// Tables, indexes, foreign keys and the commerce_batch() function are created by supabase/commerce.sql.
export function createSupabaseDb(sb: SupabaseClient, bucket: string): Db {
  const bad = (where: string, e: { message: string } | null) => {
    if (e) throw new Error(`supabase ${where}: ${e.message}`);
  };
  const fromRow = <T extends Base>(r: { data: Record<string, unknown>; version: number }): T => ({ ...r.data, version: r.version }) as unknown as T;
  const toRow = (c: Coll, doc: Base, version: number) => {
    const { version: _v, ...data } = doc as Base & Record<string, unknown>;
    void _v;
    return { id: doc.id, version, created_at: doc.createdAt, data, ...colsOf(c, doc as unknown as Record<string, unknown>) };
  };
  return {
    kind: "supabase",
    async get<T extends Base>(c: Coll, id: string) {
      const { data, error } = await sb.from(c).select("data, version").eq("id", id).maybeSingle();
      bad("get " + c, error);
      return data ? fromRow<T>(data as never) : null;
    },
    async list<T extends Base>(c: Coll, where: Where = {}, opts: { limit?: number; oldestFirst?: boolean } = {}) {
      checkWhere(c, where);
      let q = sb.from(c).select("data, version");
      for (const [k, v] of Object.entries(where)) q = q.eq((SPEC[c] as Record<string, string>)[k], v);
      const { data, error } = await q.order("created_at", { ascending: Boolean(opts.oldestFirst) }).limit(Math.min(opts.limit ?? 500, 1000));
      bad("list " + c, error);
      return (data ?? []).map((r) => fromRow<T>(r as never));
    },
    async insertIfAbsent(c, doc) {
      const { error } = await sb.from(c).insert(toRow(c, doc, 1));
      if (error?.code === "23505") return false;
      bad("insert " + c, error);
      return true;
    },
    async batch(ops) {
      const payload = ops.map((o) => ({
        kind: o.kind,
        table: o.coll,
        expected: o.kind === "cas" ? o.expected : null,
        row: toRow(o.coll, o.doc, o.kind === "cas" ? o.expected + 1 : 1),
      }));
      const { error } = await sb.rpc("commerce_batch", { ops: payload });
      if (error?.message?.includes("conflict")) throw new CommerceError("conflict", 409, error.message);
      bad("batch", error);
    },
    async putBlob(ns, id, bytes, mime) {
      const { error } = await sb.storage.from(bucket).upload(`${ns}/${id}`, bytes, { contentType: mime, upsert: false });
      bad("putBlob", error);
    },
    async getBlob(ns, id) {
      const { data, error } = await sb.storage.from(bucket).download(`${ns}/${id}`);
      if (error || !data) return null;
      return { bytes: Buffer.from(await data.arrayBuffer()), mime: data.type || "application/octet-stream" };
    },
  };
}

let instance: Db | null = null;
export function getDb(): Db {
  if (instance) return instance;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  instance = url && key ? createSupabaseDb(createClient(url, key, { auth: { persistSession: false } }), process.env.SUPABASE_EVIDENCE_BUCKET || "evidence") : createLocalDb();
  return instance;
}
/** For tests: swap the database. */
export const setDb = (db: Db | null): void => {
  instance = db;
};

/**
 * Read-modify-write with retry. `fn` must only compute (no side effects): on a version conflict it is run again on fresh data.
 * `extra` writes (history rows, payments...) are committed in the same atomic batch as the update.
 */
export async function mutate<T extends Base, R = undefined>(
  db: Db,
  coll: Coll,
  id: string,
  fn: (cur: T) => { next: T; extra?: Op[]; result?: R } | Promise<{ next: T; extra?: Op[]; result?: R }>,
): Promise<{ doc: T; result: R }> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const cur = await db.get<T>(coll, id);
    if (!cur) throw new CommerceError("not_found", 404);
    const out = await fn(cur);
    try {
      await db.batch([{ kind: "cas", coll, doc: out.next, expected: cur.version }, ...(out.extra ?? [])]);
      return { doc: { ...out.next, version: cur.version + 1 }, result: out.result as R };
    } catch (e) {
      if (e instanceof CommerceError && e.code === "conflict" && attempt < 7) {
        await sleep(5 + Math.random() * 15 * (attempt + 1));
        continue;
      }
      throw e;
    }
  }
  throw new CommerceError("conflict", 409);
}
