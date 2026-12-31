// Buyer identity. Mirrors the artisan model already used in this app: an id plus a secret token kept on the buyer's device;
// only a salted hash of the token is stored. There is no SMS/OTP provider in this project, so this is the safest compatible design.
import { randomBytes } from "node:crypto";
import type { Db } from "./db.ts";
import { normalizeMobile } from "./address.ts";
import type { Buyer } from "./types.ts";
import { clean, fail, nowIso, rid, safeEq, sha256 } from "./util.ts";

export const hashBuyerToken = (t: string): string => sha256("awaaz-buyer:" + t);
export const newBuyerToken = (): string => randomBytes(24).toString("base64url");

export async function registerBuyer(db: Db, input: { name?: unknown; phone?: unknown }): Promise<{ buyer: Omit<Buyer, "tokenHash">; token: string }> {
  const name = clean(input.name, 80);
  const phone = normalizeMobile(input.phone);
  if (name.length < 2) fail("invalid_name", 400);
  if (!phone) fail("invalid_phone", 400);
  const token = newBuyerToken();
  const buyer: Buyer = { id: rid("BUY", 4), version: 1, createdAt: nowIso(), name, phone: phone!, tokenHash: hashBuyerToken(token) };
  if (!(await db.insertIfAbsent("buyers", buyer))) fail("conflict", 409);
  const { tokenHash: _t, ...pub } = buyer;
  void _t;
  return { buyer: pub, token };
}

export async function authBuyer(db: Db, id: string, token: string): Promise<Buyer | null> {
  if (!id || !token) return null;
  const b = await db.get<Buyer>("buyers", id).catch(() => null);
  return b && safeEq(b.tokenHash, hashBuyerToken(token)) ? b : null;
}
