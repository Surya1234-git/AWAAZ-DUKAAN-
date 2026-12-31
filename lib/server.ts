import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";
import { getStore } from "./store";
import type { Artisan } from "./types";

export const newId = (): string => randomBytes(6).toString("hex");
export const newArtisanId = (): string => "ART-" + randomBytes(3).toString("hex").toUpperCase();
export const newToken = (): string => randomBytes(24).toString("base64url");
export const hashToken = (t: string): string => createHash("sha256").update("awaaz:" + t).digest("hex");

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

/** Artisan identity: id + secret token sent as headers; token is stored only as a hash. */
export async function requireArtisan(req: Request): Promise<Artisan | Response> {
  const id = req.headers.get("x-artisan-id") ?? "";
  const token = req.headers.get("x-artisan-token") ?? "";
  if (!id || !token) return json({ error: "auth_required" }, 401);
  let artisan: Artisan | null = null;
  try {
    artisan = await getStore().getArtisan(id);
  } catch {
    artisan = null;
  }
  if (!artisan || !safeEqual(artisan.tokenHash, hashToken(token))) return json({ error: "auth_invalid" }, 401);
  return artisan;
}

const WEAK_ADMIN_KEYS = new Set(["change-me", "changeme", "admin", "password", "secret", "12345678"]);

/** Returns why the configured ADMIN_KEY is unusable, or null when it is fine. */
export function adminKeyProblem(): string | null {
  const k = process.env.ADMIN_KEY?.trim() ?? "";
  if (!k) return "ADMIN_KEY is not set";
  if (WEAK_ADMIN_KEYS.has(k.toLowerCase())) return "ADMIN_KEY is a default value";
  if (k.length < 12) return "ADMIN_KEY must be at least 12 characters";
  return null;
}

/** The admin desk only works with a strong key; a missing or default key means nobody gets in. */
export function isAdmin(req: Request): boolean {
  if (adminKeyProblem()) return false;
  const key = req.headers.get("x-admin-key") ?? "";
  return safeEqual(key, process.env.ADMIN_KEY!.trim());
}

/** In-memory limiter. Per server instance only: used as the fallback when no shared store is available. */
const hits = new Map<string, number[]>();
function rateLimitedLocal(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return true;
  }
  recent.push(now);
  hits.set(key, recent);
  return false;
}

/**
 * Rate limit shared across server instances when Supabase is configured (so serverless scale-out cannot bypass it).
 * Falls back to the in-memory limiter if the shared store is missing or errors, so a database blip never blocks artisans.
 */
export async function rateLimited(key: string, max: number, windowMs: number): Promise<boolean> {
  const store = getStore();
  if (store.hit) {
    try {
      return await store.hit(key, max, windowMs);
    } catch (e) {
      console.warn("[ratelimit] shared limiter failed, using local:", (e as Error).message);
    }
  }
  return rateLimitedLocal(key, max, windowMs);
}

export async function baseUrl(): Promise<string> {
  if (process.env.NEXT_PUBLIC_BASE_URL && !process.env.NEXT_PUBLIC_BASE_URL.includes("localhost")) {
    return process.env.NEXT_PUBLIC_BASE_URL.replace(/\/$/, "");
  }
  try {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host");
    if (host) return `${h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https")}://${host}`;
  } catch {
    /* not in a request */
  }
  return (process.env.NEXT_PUBLIC_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
}

export const tamperDemoEnabled = (): boolean =>
  process.env.ENABLE_TAMPER_DEMO ? process.env.ENABLE_TAMPER_DEMO === "true" : process.env.NODE_ENV !== "production";
