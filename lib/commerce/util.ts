// Small shared helpers for the commerce layer. No framework imports, so everything here runs under `node --test`.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const nowIso = (): string => new Date().toISOString();
export const sha256 = (d: string | Uint8Array): string => createHash("sha256").update(d).digest("hex");
export const hmacHex = (secret: string, data: string | Uint8Array): string => createHmac("sha256", secret).update(data).digest("hex");

export function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Random, unguessable id such as CMP-9F3A1C20AB. */
export const rid = (prefix: string, bytes = 5): string => `${prefix}-${randomBytes(bytes).toString("hex").toUpperCase()}`;

/** Deterministic id: the same inputs always give the same id. Used so a repeated click or callback cannot create a second record. */
export const detId = (prefix: string, ...parts: string[]): string => `${prefix}-${sha256(parts.join("|")).slice(0, 10).toUpperCase()}`;

export class CommerceError extends Error {
  code: string;
  status: number;
  constructor(code: string, status = 400, message?: string) {
    super(message ?? code);
    this.code = code;
    this.status = status;
  }
}

export function fail(code: string, status = 400, message?: string): never {
  throw new CommerceError(code, status, message);
}

/** Trim, strip control characters, cap length. Never trust free text from a client. */
export function clean(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);
}

export const addHours = (iso: string, h: number): string => new Date(Date.parse(iso) + h * 3_600_000).toISOString();
export const addDays = (iso: string, d: number): string => addHours(iso, d * 24);
export const isPast = (iso: string | undefined, now: string): boolean => Boolean(iso) && Date.parse(iso!) < Date.parse(now);

export const SYSTEM_ACTOR = { role: "system" as const, name: "system" };
