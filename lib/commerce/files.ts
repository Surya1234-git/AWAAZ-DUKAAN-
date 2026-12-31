// Upload validation shared by complaint evidence and package photos.
// The browser's claimed type is ignored: the bytes decide. Images are re-encoded (this drops EXIF/GPS and any hidden payload).
import { sha256 } from "./util.ts";
import { fail } from "./util.ts";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export type Sniffed = { mime: "image/jpeg" | "image/png" | "image/webp" | "application/pdf"; ext: string };

export function sniff(b: Uint8Array): Sniffed | null {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: "image/png", ext: "png" };
  if (b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return { mime: "image/webp", ext: "webp" };
  if (b.length > 8 && String.fromCharCode(...b.slice(0, 5)) === "%PDF-") return { mime: "application/pdf", ext: "pdf" };
  return null;
}

export type Processed = { bytes: Buffer; mime: string; size: number; sha256: string };

export async function processUpload(input: Uint8Array, opts: { imagesOnly?: boolean } = {}): Promise<Processed> {
  if (!input.length) fail("empty_file", 400);
  if (input.length > MAX_UPLOAD_BYTES) fail("file_too_large", 413, "Files can be at most 5 MB.");
  const kind = sniff(input);
  if (!kind || (opts.imagesOnly && kind.mime === "application/pdf")) fail("unsupported_file", 415, opts.imagesOnly ? "Only JPEG, PNG or WebP photos are accepted." : "Only JPEG, PNG, WebP photos or PDF files are accepted.");
  if (kind!.mime === "application/pdf") {
    const bytes = Buffer.from(input);
    return { bytes, mime: kind!.mime, size: bytes.length, sha256: sha256(bytes) };
  }
  try {
    const sharp = (await import("sharp")).default;
    const bytes = await sharp(input, { limitInputPixels: 100_000_000 }).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
    return { bytes, mime: "image/jpeg", size: bytes.length, sha256: sha256(bytes) };
  } catch {
    return fail("unsupported_file", 415, "That image could not be read.");
  }
}

/** Antivirus hook. No scanner is bundled: files are marked "not_scanned" unless a scanner is wired in here. */
export async function scan(_bytes: Uint8Array): Promise<"not_scanned" | "clean" | "infected"> {
  return "not_scanned";
}
