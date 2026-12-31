// Thin helpers shared by the route handlers. All authorization happens here, on the server, from headers: never from the request body.
import { authBuyer } from "./auth.ts";
import { CommerceError, clean } from "./util.ts";
import type { Buyer } from "./types.ts";
import { adminKeyProblem, baseUrl, isAdmin, json, rateLimited, requireArtisan } from "../server";
import { clientIp } from "../ip";
import { getDb } from "./db.ts";
import type { Artisan } from "../types";
import type { Viewer } from "./complaints.ts";

export { baseUrl, json };

/** Runs a handler and turns known errors into clean JSON. Unknown errors are logged and shown as a generic message. */
export async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof CommerceError) return json({ error: e.code, message: e.message === e.code ? undefined : e.message }, e.status);
    console.error("[commerce]", e);
    return json({ error: "server_error", message: "Something went wrong on our side. Please try again." }, 500);
  }
}

export async function readJson(req: Request, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  const text = await req.text();
  if (text.length > maxBytes) throw new CommerceError("too_large", 413);
  try {
    const v = JSON.parse(text || "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw new CommerceError("bad_json", 400);
}

export async function buyerAuth(req: Request): Promise<Buyer> {
  const b = await authBuyer(getDb(), req.headers.get("x-buyer-id") ?? "", req.headers.get("x-buyer-token") ?? "");
  if (!b) throw new CommerceError("auth_required", 401, "Please set up your buyer profile first.");
  return b;
}

export async function artisanAuth(req: Request): Promise<Artisan> {
  const a = await requireArtisan(req);
  if (a instanceof Response) throw new CommerceError("auth_required", 401);
  return a;
}

export function adminAuth(req: Request): { role: "admin"; name: string } {
  if (adminKeyProblem()) throw new CommerceError("admin_disabled", 503, "ADMIN_KEY is not set to a strong value on this server.");
  if (!isAdmin(req)) throw new CommerceError("auth_required", 401);
  // The admin key is shared, so the officer's name is self-declared. It is recorded on every action but is not proof of identity.
  return { role: "admin", name: clean(req.headers.get("x-admin-name"), 40) || "admin" };
}

/** Works out who is calling (admin, buyer or artisan) for endpoints shared between roles. */
export async function anyViewer(req: Request): Promise<Viewer> {
  if (req.headers.get("x-admin-key")) return adminAuth(req);
  if (req.headers.get("x-buyer-id")) {
    const b = await buyerAuth(req);
    return { role: "buyer", id: b.id, name: b.name };
  }
  if (req.headers.get("x-artisan-id")) {
    const a = await artisanAuth(req);
    return { role: "artisan", id: a.id, name: a.name };
  }
  throw new CommerceError("auth_required", 401);
}

export async function limit(req: Request, bucket: string, max: number, windowMs: number): Promise<void> {
  if (await rateLimited(`${bucket}:${clientIp(req)}`, max, windowMs)) throw new CommerceError("rate_limited", 429, "Too many requests. Please wait a moment.");
}

export const file = (bytes: Uint8Array | Buffer, mime: string, name?: string, inline = false): Response =>
  new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": mime,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      ...(name ? { "content-disposition": `${inline ? "inline" : "attachment"}; filename="${name.replace(/[^\w.\- ]/g, "_")}"` } : {}),
    },
  });
