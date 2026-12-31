// Photo coach: quick checks on the phone, before upload, so a poor photo is retaken instead of being sent and then doubted.
// Advice only, never a block: plain-metal or plain-white products can legitimately look "flat", so the artisan decides.
// All maths is on a small greyscale copy, so it is instant and nothing leaves the phone.

export type CoachIssue = "dark" | "bright" | "blurry" | "small";

export const COACH_TEXT: Record<CoachIssue, { hi: string; en: string }> = {
  dark: { hi: "रोशनी कम है। खिड़की के पास या बाहर की रोशनी में फ़ोटो खींचिए।", en: "Too dark. Take the photo near a window or outdoors." },
  bright: { hi: "फ़ोटो बहुत चमकीली है। सीधी धूप या फ़्लैश से बचिए।", en: "Too bright. Avoid direct sun or flash." },
  blurry: { hi: "फ़ोटो धुँधली लग रही है। फ़ोन को स्थिर पकड़िए और फिर से खींचिए।", en: "Looks blurry. Hold the phone steady and retake." },
  small: { hi: "फ़ोटो बहुत छोटी है। थोड़ा पास आकर खींचिए।", en: "Photo is too small. Move a little closer." },
};

export const THRESHOLDS = { dark: 70, bright: 232, blurry: 20, minSide: 480 } as const;

/** gray = luminance 0..255, row-major, width*height values. */
export function measureGray(gray: ArrayLike<number>, w: number, h: number): { mean: number; sharpness: number } {
  const n = w * h;
  if (n === 0) return { mean: 0, sharpness: 0 };
  let sum = 0;
  for (let i = 0; i < n; i++) sum += gray[i];
  // Sharpness = variance of the Laplacian (how strongly neighbouring pixels differ). Blur flattens it towards zero.
  let ls = 0;
  let ls2 = 0;
  let c = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      ls += lap;
      ls2 += lap * lap;
      c++;
    }
  }
  const m = c ? ls / c : 0;
  return { mean: sum / n, sharpness: c ? ls2 / c - m * m : 0 };
}

export function coach(input: { width: number; height: number; mean: number; sharpness: number }): CoachIssue[] {
  const out: CoachIssue[] = [];
  if (Math.min(input.width, input.height) < THRESHOLDS.minSide) out.push("small");
  if (input.mean < THRESHOLDS.dark) out.push("dark");
  else if (input.mean > THRESHOLDS.bright) out.push("bright");
  // A very dark photo is also low in detail; report the cause (light) rather than a second, misleading "blurry".
  if (input.sharpness < THRESHOLDS.blurry && !out.includes("dark")) out.push("blurry");
  return out;
}

/** Browser only: decodes the picked file at 160px wide and returns advice. Never throws; returns [] if anything is unsupported. */
export async function coachFile(file: Blob): Promise<CoachIssue[]> {
  try {
    const bmp = await createImageBitmap(file);
    const w = 160;
    const h = Math.max(1, Math.round((bmp.height / bmp.width) * w));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(bmp, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    const { mean, sharpness } = measureGray(gray, w, h);
    const res = coach({ width: bmp.width, height: bmp.height, mean, sharpness });
    bmp.close?.();
    return res;
  } catch {
    return [];
  }
}
