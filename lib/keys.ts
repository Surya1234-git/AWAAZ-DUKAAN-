import fs from "node:fs";
import path from "node:path";
import { generateKeyPair, keyId } from "./crypto.ts";

export const DATA_DIR =
  process.env.DATA_DIR || (process.env.VERCEL ? "/tmp/awaaz-data" : path.join(process.cwd(), ".data"));

type Keys = { publicKey: string; secretKey: string };
let cached: Keys | null = null;

/** Env keys win. Otherwise a dev key is generated once and kept in .data/keys.json. */
export function getKeys(): Keys {
  if (cached) return cached;
  const secretKey = process.env.SIGNING_SECRET_KEY?.trim();
  const publicKey = process.env.SIGNING_PUBLIC_KEY?.trim();
  if (secretKey && publicKey) {
    cached = { secretKey, publicKey };
    return cached;
  }
  if (process.env.NODE_ENV === "production" && process.env.VERCEL) {
    throw new Error("SIGNING_SECRET_KEY and SIGNING_PUBLIC_KEY must be set in production. Run `npm run keygen`.");
  }
  const file = path.join(DATA_DIR, "keys.json");
  try {
    cached = JSON.parse(fs.readFileSync(file, "utf8")) as Keys;
    return cached;
  } catch {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    cached = generateKeyPair();
    fs.writeFileSync(file, JSON.stringify(cached), { mode: 0o600 });
    return cached;
  }
}

export const trustedPublicKey = (): string => getKeys().publicKey;
export const currentKeyId = (): string => keyId(getKeys().publicKey);

/**
 * Key ring for rotation. Every product stores the keyId it was signed with. To rotate: generate a new pair (npm run keygen),
 * put it in SIGNING_*, and list the OLD public key(s) here so old proofs keep verifying:
 *   RETIRED_PUBLIC_KEYS=<oldKeyId>:<oldPublicKeyBase64>,<anotherKeyId>:<anotherPublicKey>
 * Retired keys can only verify, never sign. A keyId that is unknown falls back to the current key (and then fails honestly).
 */
export function publicKeyForKeyId(kid?: string): string {
  const current = getKeys().publicKey;
  if (!kid || kid === keyId(current)) return current;
  for (const entry of (process.env.RETIRED_PUBLIC_KEYS ?? "").split(",")) {
    const [id, pub] = entry.trim().split(":");
    if (id === kid && pub) return pub.trim();
  }
  return current;
}
