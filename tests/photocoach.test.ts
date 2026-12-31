import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { coach, measureGray, THRESHOLDS } from "../lib/photoCoach.ts";

const sharp = createRequire(import.meta.url)("sharp");

// A textured "product" photo: stripes + noise + a few edges, then degraded in the ways a real phone photo is.
async function gray160(opts: { blurSigma?: number; brightness?: number; width?: number } = {}) {
  const W = 640, H = 480;
  const raw = Buffer.alloc(W * H * 3);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const stripe = Math.sin(x / 5) * 40 + Math.sin(y / 7) * 30;
    const v = Math.max(0, Math.min(255, 128 + stripe + (rnd() - 0.5) * 60 + ((x + y) % 97 < 3 ? 60 : 0)));
    const i = (y * W + x) * 3; raw[i] = v; raw[i + 1] = v * 0.9; raw[i + 2] = v * 0.8;
  }
  let img = sharp(raw, { raw: { width: W, height: H, channels: 3 } });
  if (opts.blurSigma) img = img.blur(opts.blurSigma);
  if (opts.brightness) img = img.modulate({ brightness: opts.brightness });
  const { data, info } = await img.resize(160).greyscale().raw().toBuffer({ resolveWithObject: true });
  return { gray: data, w: info.width, h: info.height };
}

test("a sharp, well-lit textured photo gets no advice", async () => {
  const g = await gray160();
  const m = measureGray(g.gray, g.w, g.h);
  assert.ok(m.sharpness > THRESHOLDS.blurry * 5, "sharp image is far above the blur threshold: " + m.sharpness);
  assert.deepEqual(coach({ width: 1600, height: 1200, ...m }), []);
});

test("a blurred photo is called blurry, with a wide margin around the threshold", async () => {
  const sharpM = (({ gray, w, h }) => measureGray(gray, w, h))(await gray160());
  const blurM = (({ gray, w, h }) => measureGray(gray, w, h))(await gray160({ blurSigma: 6 }));
  assert.ok(blurM.sharpness < THRESHOLDS.blurry, "blurred below threshold: " + blurM.sharpness);
  assert.ok(sharpM.sharpness > blurM.sharpness * 10, "blur removes most of the detail");
  assert.ok(coach({ width: 1600, height: 1200, ...blurM }).includes("blurry"));
});

test("dark and overexposed photos are named correctly, and dark does not also say blurry", async () => {
  const darkG = await gray160({ brightness: 0.25 });
  const dm = measureGray(darkG.gray, darkG.w, darkG.h);
  const dark = coach({ width: 1600, height: 1200, ...dm });
  assert.ok(dark.includes("dark") && !dark.includes("blurry"), JSON.stringify(dark) + " mean=" + dm.mean);
  const white = new Uint8Array(160 * 120).fill(250);
  const wm = measureGray(white, 160, 120);
  assert.ok(coach({ width: 1600, height: 1200, ...wm }).includes("bright"));
});

test("a small photo is flagged, and an empty image is safe", () => {
  assert.ok(coach({ width: 320, height: 240, mean: 128, sharpness: 500 }).includes("small"));
  assert.deepEqual(measureGray([], 0, 0), { mean: 0, sharpness: 0 });
});
