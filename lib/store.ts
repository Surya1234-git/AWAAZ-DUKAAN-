import fs from "node:fs/promises";
import path from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { DATA_DIR } from "./keys";
import type { Artisan, Product, Report, Stats } from "./types";

export interface Store {
  kind: "local" | "supabase";
  getArtisan(id: string): Promise<Artisan | null>;
  saveArtisan(a: Artisan): Promise<void>;
  listArtisans(): Promise<Artisan[]>;
  getProduct(id: string): Promise<Product | null>;
  saveProduct(p: Product): Promise<void>;
  listPublished(opts?: { artisanId?: string; limit?: number }): Promise<Product[]>;
  listNeedsReview(): Promise<Product[]>;
  putImage(id: string, bytes: Buffer, mime: string): Promise<void>;
  getImage(id: string): Promise<{ bytes: Buffer; mime: string } | null>;
  /** Permanently removes a product with its photo, counters and (draft) data. Reports about it are kept for the audit trail. */
  deleteProduct(id: string): Promise<void>;
  /** Deletes drafts never published (older than draftMs) and unpublished products (older than unpublishedMs). Returns how many. */
  purgeStale(draftMs: number, unpublishedMs: number): Promise<number>;
  bumpStat(id: string, kind: "view" | "tap"): Promise<void>;
  getStats(ids: string[]): Promise<Record<string, Stats>>;
  addReport(r: Report): Promise<void>;
  getReport(id: string): Promise<Report | null>;
  saveReport(r: Report): Promise<void>;
  listReports(status?: Report["status"]): Promise<Report[]>;
  findArtisanByTelegram(field: "chatId" | "linkCode", value: string | number): Promise<Artisan | null>;
  /** Shared rate limiter. Returns true when the caller is OVER the limit. Only the Supabase store implements it. */
  hit?(key: string, max: number, windowMs: number): Promise<boolean>;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,40}$/;
export const isSafeId = (id: string): boolean => SAFE_ID.test(id);
const assertId = (id: string) => {
  if (!isSafeId(id)) throw new Error("invalid id");
};

/* ------------------------------ local JSON files ------------------------------ */

function localStore(): Store {
  const dir = (name: string) => path.join(DATA_DIR, name);
  const readJson = async <T>(file: string): Promise<T | null> => {
    try {
      return JSON.parse(await fs.readFile(file, "utf8")) as T;
    } catch {
      return null;
    }
  };
  const writeJson = async (file: string, data: unknown) => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const tmp = file + "." + process.pid + ".tmp";
    await fs.writeFile(tmp, JSON.stringify(data, null, 2));
    await fs.rename(tmp, file);
  };
  const readAll = async <T>(name: string): Promise<T[]> => {
    let files: string[] = [];
    try {
      files = (await fs.readdir(dir(name))).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    const items = await Promise.all(files.map((f) => readJson<T>(path.join(dir(name), f))));
    return items.filter((x) => x !== null) as T[];
  };

  return {
    kind: "local",
    async getArtisan(id) {
      assertId(id);
      return readJson<Artisan>(path.join(dir("artisans"), id + ".json"));
    },
    async saveArtisan(a) {
      assertId(a.id);
      await writeJson(path.join(dir("artisans"), a.id + ".json"), a);
    },
    async listArtisans() {
      const all = await readAll<Artisan>("artisans");
      return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getProduct(id) {
      assertId(id);
      return readJson<Product>(path.join(dir("products"), id + ".json"));
    },
    async saveProduct(p) {
      assertId(p.id);
      await writeJson(path.join(dir("products"), p.id + ".json"), p);
    },
    async listPublished({ artisanId, limit = 24 } = {}) {
      const all = await readAll<Product>("products");
      return all
        .filter((p) => p.status === "published" && (!artisanId || p.artisanId === artisanId))
        .sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""))
        .slice(0, limit);
    },
    async listNeedsReview() {
      const all = await readAll<Product>("products");
      return all.filter((p) => p.status === "published" && p.reviewStatus === "needs_review");
    },
    async deleteProduct(id) {
      assertId(id);
      for (const f of [path.join(dir("products"), id + ".json"), path.join(dir("images"), id), path.join(dir("images"), id + ".mime"), path.join(dir("stats"), id + ".json")]) {
        await fs.rm(f, { force: true });
      }
    },
    async purgeStale(draftMs, unpublishedMs) {
      const now = Date.now();
      let n = 0;
      for (const p of await readAll<Product>("products")) {
        const age = (iso?: string) => (iso ? now - Date.parse(iso) : 0);
        const stale = (p.status === "draft" && age(p.createdAt) > draftMs) || (p.status === "unpublished" && age(p.unpublishedAt ?? p.createdAt) > unpublishedMs);
        if (stale) {
          await this.deleteProduct(p.id);
          n++;
        }
      }
      return n;
    },
    // Stats are best-effort counters. Concurrent hits on one product can occasionally lose an increment locally;
    // the Supabase store uses an atomic SQL function instead.
    async bumpStat(id, kind) {
      assertId(id);
      const file = path.join(dir("stats"), id + ".json");
      const cur = (await readJson<Stats>(file)) ?? { views: 0, taps: 0 };
      if (kind === "view") cur.views++;
      else cur.taps++;
      await writeJson(file, cur);
    },
    async getStats(ids) {
      const out: Record<string, Stats> = {};
      for (const id of ids) {
        if (!isSafeId(id)) continue;
        out[id] = (await readJson<Stats>(path.join(dir("stats"), id + ".json"))) ?? { views: 0, taps: 0 };
      }
      return out;
    },
    async addReport(r) {
      assertId(r.id);
      await writeJson(path.join(dir("reports"), r.id + ".json"), r);
    },
    async getReport(id) {
      assertId(id);
      return readJson<Report>(path.join(dir("reports"), id + ".json"));
    },
    async saveReport(r) {
      assertId(r.id);
      await writeJson(path.join(dir("reports"), r.id + ".json"), r);
    },
    async listReports(status) {
      const all = await readAll<Report>("reports");
      return all.filter((r) => !status || r.status === status).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async findArtisanByTelegram(field, value) {
      const all = await readAll<Artisan>("artisans");
      return all.find((a) => a.tg?.[field] !== undefined && String(a.tg[field]) === String(value)) ?? null;
    },
    async putImage(id, bytes, mime) {
      assertId(id);
      await fs.mkdir(dir("images"), { recursive: true });
      await fs.writeFile(path.join(dir("images"), id), bytes);
      await fs.writeFile(path.join(dir("images"), id + ".mime"), mime);
    },
    async getImage(id) {
      assertId(id);
      try {
        const [bytes, mime] = await Promise.all([
          fs.readFile(path.join(dir("images"), id)),
          fs.readFile(path.join(dir("images"), id + ".mime"), "utf8"),
        ]);
        return { bytes, mime };
      } catch {
        return null;
      }
    },
  };
}

/* ------------------------------ Supabase ------------------------------ */
// Tables and bucket are created by supabase/schema.sql. Rows are { id, data jsonb, ... }.

function supabaseStore(sb: SupabaseClient, bucket: string): Store {
  const fail = (where: string, error: { message: string } | null) => {
    if (error) throw new Error(`supabase ${where}: ${error.message}`);
  };
  return {
    kind: "supabase",
    async getArtisan(id) {
      const { data, error } = await sb.from("artisans").select("data").eq("id", id).maybeSingle();
      fail("getArtisan", error);
      return (data?.data as Artisan) ?? null;
    },
    async saveArtisan(a) {
      const { error } = await sb.from("artisans").upsert({ id: a.id, data: a, created_at: a.createdAt });
      fail("saveArtisan", error);
    },
    async listArtisans() {
      const { data, error } = await sb.from("artisans").select("data").order("created_at", { ascending: false }).limit(500);
      fail("listArtisans", error);
      return (data ?? []).map((r) => r.data as Artisan);
    },
    async getProduct(id) {
      const { data, error } = await sb.from("products").select("data").eq("id", id).maybeSingle();
      fail("getProduct", error);
      return (data?.data as Product) ?? null;
    },
    async saveProduct(p) {
      const { error } = await sb.from("products").upsert({
        id: p.id,
        artisan_id: p.artisanId,
        status: p.status,
        review_status: p.reviewStatus,
        data: p,
        created_at: p.createdAt,
        published_at: p.publishedAt ?? null,
      });
      fail("saveProduct", error);
    },
    async listPublished({ artisanId, limit = 24 } = {}) {
      let q = sb.from("products").select("data").eq("status", "published");
      if (artisanId) q = q.eq("artisan_id", artisanId);
      const { data, error } = await q.order("published_at", { ascending: false }).limit(limit);
      fail("listPublished", error);
      return (data ?? []).map((r) => r.data as Product);
    },
    async listNeedsReview() {
      const { data, error } = await sb
        .from("products")
        .select("data")
        .eq("status", "published")
        .eq("review_status", "needs_review")
        .limit(200);
      fail("listNeedsReview", error);
      return (data ?? []).map((r) => r.data as Product);
    },
    async putImage(id, bytes, mime) {
      const { error } = await sb.storage.from(bucket).upload(id, bytes, { contentType: mime, upsert: true });
      fail("putImage", error);
    },
    async getImage(id) {
      const { data, error } = await sb.storage.from(bucket).download(id);
      if (error || !data) return null;
      return { bytes: Buffer.from(await data.arrayBuffer()), mime: data.type || "image/jpeg" };
    },
    async deleteProduct(id) {
      fail("deleteProduct", (await sb.from("products").delete().eq("id", id)).error);
      await sb.storage.from(bucket).remove([id]);
      await sb.from("product_stats").delete().eq("product_id", id);
    },
    async purgeStale(draftMs, unpublishedMs) {
      const now = Date.now();
      const { data: drafts, error: e1 } = await sb
        .from("products").select("id")
        .eq("status", "draft").lt("created_at", new Date(now - draftMs).toISOString()).limit(200);
      fail("purge drafts", e1);
      const { data: gone, error: e2 } = await sb.from("products").select("id, data").eq("status", "unpublished").limit(200);
      fail("purge unpublished", e2);
      const ids = [
        ...(drafts ?? []).map((r) => r.id as string),
        ...(gone ?? []).filter((r) => now - Date.parse((r.data as Product).unpublishedAt ?? (r.data as Product).createdAt) > unpublishedMs).map((r) => r.id as string),
      ];
      for (const id of ids) await this.deleteProduct(id);
      return ids.length;
    },
    async bumpStat(id, kind) {
      const { error } = await sb.rpc("bump_stat", { pid: id, kind });
      fail("bumpStat", error);
    },
    async getStats(ids) {
      const out: Record<string, Stats> = {};
      if (ids.length === 0) return out;
      const { data, error } = await sb.from("product_stats").select("product_id, views, taps").in("product_id", ids);
      fail("getStats", error);
      for (const id of ids) out[id] = { views: 0, taps: 0 };
      for (const r of data ?? []) out[r.product_id as string] = { views: Number(r.views), taps: Number(r.taps) };
      return out;
    },
    async addReport(r) {
      const { error } = await sb.from("reports").insert({ id: r.id, product_id: r.productId, status: r.status, data: r, created_at: r.createdAt });
      fail("addReport", error);
    },
    async getReport(id) {
      const { data, error } = await sb.from("reports").select("data").eq("id", id).maybeSingle();
      fail("getReport", error);
      return (data?.data as Report) ?? null;
    },
    async saveReport(r) {
      const { error } = await sb.from("reports").upsert({ id: r.id, product_id: r.productId, status: r.status, data: r, created_at: r.createdAt });
      fail("saveReport", error);
    },
    async listReports(status) {
      let q = sb.from("reports").select("data");
      if (status) q = q.eq("status", status);
      const { data, error } = await q.order("created_at", { ascending: false }).limit(300);
      fail("listReports", error);
      return (data ?? []).map((r) => r.data as Report);
    },
    async findArtisanByTelegram(field, value) {
      const { data, error } = await sb.from("artisans").select("data").eq(`data->tg->>${field}`, String(value)).limit(1).maybeSingle();
      fail("findArtisanByTelegram", error);
      return (data?.data as Artisan) ?? null;
    },
    async hit(key, max, windowMs) {
      const since = new Date(Date.now() - windowMs).toISOString();
      const { count, error } = await sb
        .from("rate_hits")
        .select("key", { count: "exact", head: true })
        .eq("key", key)
        .gte("ts", since);
      fail("rate count", error);
      if ((count ?? 0) >= max) return true;
      const ins = await sb.from("rate_hits").insert({ key });
      fail("rate insert", ins.error);
      // Opportunistic cleanup so the table stays small.
      if (Math.random() < 0.02) await sb.from("rate_hits").delete().lt("ts", new Date(Date.now() - 24 * 3600_000).toISOString());
      return false;
    },
  };
}

let instance: Store | null = null;
export function getStore(): Store {
  if (instance) return instance;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  instance =
    url && key
      ? supabaseStore(createClient(url, key, { auth: { persistSession: false } }), process.env.SUPABASE_BUCKET || "photos")
      : localStore();
  return instance;
}
