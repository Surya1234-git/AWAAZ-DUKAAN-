// Generates an Ed25519 key pair for signing product records.
// Copy the two lines into .env.local (and into Vercel project env vars).
import nacl from "tweetnacl";

const kp = nacl.sign.keyPair();
const b64 = (u8) => Buffer.from(u8).toString("base64");
console.log(`SIGNING_PUBLIC_KEY=${b64(kp.publicKey)}`);
console.log(`SIGNING_SECRET_KEY=${b64(kp.secretKey)}`);
console.error("\nKeep SIGNING_SECRET_KEY private. Anyone with it can forge 'Verified' records.");
