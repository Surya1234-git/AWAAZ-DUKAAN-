import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { Address, Order } from "./types.ts";
import { clean, fail } from "./util.ts";

export const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana", "Himachal Pradesh",
  "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram", "Nagaland", "Odisha",
  "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Andaman and Nicobar Islands", "Chandigarh", "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh",
  "Lakshadweep", "Puducherry",
];

export const normalizeMobile = (raw: unknown): string | null => {
  const d = String(raw ?? "").replace(/\D/g, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d.length === 11 && d.startsWith("0") ? d.slice(1) : d;
  return /^[6-9]\d{9}$/.test(ten) ? "91" + ten : null;
};

/** Validates and normalizes a delivery address. Throws CommerceError("invalid_address") listing the bad fields. */
export function validateAddress(input: unknown): Address {
  const a = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const bad: string[] = [];
  const fullName = clean(a.fullName, 80);
  const phone = normalizeMobile(a.phone);
  const house = clean(a.house, 100);
  const street = clean(a.street, 120);
  const city = clean(a.city, 80);
  const district = clean(a.district, 60);
  const state = INDIAN_STATES.find((s) => s.toLowerCase() === clean(a.state, 60).toLowerCase()) ?? "";
  const pin = clean(a.pin, 10).replace(/\s/g, "");
  if (fullName.length < 2) bad.push("fullName");
  if (!phone) bad.push("phone");
  if (!house) bad.push("house");
  if (!street) bad.push("street");
  if (city.length < 2) bad.push("city");
  if (district.length < 2) bad.push("district");
  if (!state) bad.push("state");
  if (!/^[1-9]\d{5}$/.test(pin)) bad.push("pin");
  if (bad.length) fail("invalid_address", 400, "Check: " + bad.join(", "));
  const instructions = clean(a.instructions, 200);
  return { fullName, phone: phone!, house, street, city, district, state, pin, ...(instructions ? { instructions } : {}) };
}

/* ------------- optional at-rest encryption of the delivery address (AES-256-GCM) ------------- */
// Set DATA_ENCRYPTION_KEY to a base64 string; any string works, it is stretched with SHA-256.
// Without it the address is stored as a normal field in the (private, service-role only) table.
const keyBytes = (): Buffer | null => {
  const k = process.env.DATA_ENCRYPTION_KEY?.trim();
  return k ? createHash("sha256").update("awaaz-address:" + k).digest() : null;
};

export function sealAddress(a: Address): { address?: Address; addressEnc?: string } {
  const key = keyBytes();
  if (!key) return { address: a };
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(a), "utf8"), c.final()]);
  return { addressEnc: [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".") };
}

export function openAddress(o: Pick<Order, "address" | "addressEnc">): Address | null {
  if (o.address) return o.address;
  if (!o.addressEnc) return null;
  const key = keyBytes();
  if (!key) return null; // sealed but key missing: fail closed
  try {
    const [iv, tag, enc] = o.addressEnc.split(".").map((p) => Buffer.from(p, "base64"));
    const d = createDecipheriv("aes-256-gcm", key, iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(enc), d.final()]).toString("utf8")) as Address;
  } catch {
    return null;
  }
}

/** What an artisan may see before accepting: enough to judge shipping, not enough to contact or locate the buyer. */
export const coarseAddress = (a: Address) => ({ city: a.city, district: a.district, state: a.state, pin: a.pin });
