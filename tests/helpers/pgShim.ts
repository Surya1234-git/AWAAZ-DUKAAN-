// A tiny stand-in for the parts of @supabase/supabase-js that createSupabaseDb uses, backed by a real Postgres connection.
// Lets the whole commerce test-suite run against the real SQL in supabase/commerce.sql (TEST_PG=postgres://...).
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";

type Res = { data: unknown; error: { message: string; code?: string } | null };
const err = (e: unknown): Res => ({ data: null, error: { message: (e as Error).message, code: (e as { code?: string }).code } });

class Query implements PromiseLike<Res> {
  private where: [string, unknown][] = [];
  private ord = "";
  private lim = 0;
  private pool: pg.Pool;
  private table: string;
  private cols: string;
  constructor(pool: pg.Pool, table: string, cols: string) {
    this.pool = pool;
    this.table = table;
    this.cols = cols;
  }
  eq(col: string, v: unknown) { this.where.push([col, v]); return this; }
  order(col: string, o: { ascending: boolean }) { this.ord = ` order by ${col} ${o.ascending ? "asc" : "desc"}, id`; return this; }
  limit(n: number) { this.lim = n; return this; }
  private sql() {
    const w = this.where.map(([c], i) => `${c} = $${i + 1}`).join(" and ");
    return { text: `select ${this.cols} from ${this.table}${w ? " where " + w : ""}${this.ord}${this.lim ? " limit " + this.lim : ""}`, values: this.where.map(([, v]) => v) };
  }
  async maybeSingle(): Promise<Res> {
    try { const r = await this.pool.query(this.sql()); return { data: r.rows[0] ?? null, error: null }; } catch (e) { return err(e); }
  }
  then<A, B>(ok?: ((v: Res) => A | PromiseLike<A>) | null, bad?: ((e: unknown) => B | PromiseLike<B>) | null) {
    return (async (): Promise<Res> => { try { return { data: (await this.pool.query(this.sql())).rows, error: null }; } catch (e) { return err(e); } })().then(ok, bad);
  }
}

export function pgSupabase(pool: pg.Pool): SupabaseClient {
  const blobs = new Map<string, { bytes: Buffer; type: string }>();
  const client = {
    from: (table: string) => ({
      select: (cols: string) => new Query(pool, table, cols),
      insert: async (row: Record<string, unknown>): Promise<Res> => {
        const keys = Object.keys(row);
        try {
          await pool.query(`insert into ${table} (${keys.join(",")}) values (${keys.map((_, i) => `$${i + 1}${keys[i] === "data" ? "::jsonb" : ""}`).join(",")})`, keys.map((k) => (k === "data" ? JSON.stringify(row[k]) : row[k])));
          return { data: null, error: null };
        } catch (e) { return err(e); }
      },
    }),
    rpc: async (fn: string, args: { ops: unknown }): Promise<Res> => {
      try { await pool.query(`select ${fn}($1::jsonb)`, [JSON.stringify(args.ops)]); return { data: null, error: null }; } catch (e) { return err(e); }
    },
    storage: {
      from: () => ({
        upload: async (p: string, bytes: Uint8Array, o: { contentType: string }): Promise<Res> => { blobs.set(p, { bytes: Buffer.from(bytes), type: o.contentType }); return { data: null, error: null }; },
        download: async (p: string) => { const b = blobs.get(p); return b ? { data: new Blob([new Uint8Array(b.bytes)], { type: b.type }), error: null } : { data: null, error: { message: "not found" } }; },
      }),
    },
  };
  return client as unknown as SupabaseClient;
}

/** A fresh schema per call, with the project's real SQL applied, so tests never see each other's rows. */
export async function freshSchema(url: string): Promise<pg.Pool> {
  const name = "t_" + Math.random().toString(36).slice(2, 10);
  const admin = new pg.Pool({ connectionString: url, max: 1, allowExitOnIdle: true });
  await admin.query(`create schema ${name}`);
  await admin.end();
  const pool = new pg.Pool({ connectionString: url, max: 4, idleTimeoutMillis: 200, allowExitOnIdle: true, options: `-c search_path=${name},public` });
  for (const f of ["schema.sql", "commerce.sql"]) {
    const sql = fs.readFileSync(path.join(process.cwd(), "supabase", f), "utf8");
    await pool.query(sql);
  }
  for (const id of ["ART-AAAAAA", "ART-BBBBBB"]) await pool.query("insert into artisans (id, data) values ($1, '{}'::jsonb) on conflict do nothing", [id]);
  return pool;
}
