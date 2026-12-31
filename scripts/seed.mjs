// Seeds a few clearly-labelled DEMO shops through the real API so the homepage isn't empty.
// Usage: npm run dev   (in one terminal)   then   node scripts/seed.mjs
// Optional: BASE=https://your-app.vercel.app  ADMIN_KEY=... (also marks the demo artisans as verified)
//
// Honesty note: the artisans are named "(demo)" and the photos are generated abstract patterns,
// not real products. Do not present them as real artisans in a submission.
import zlib from "node:zlib";

const BASE = (process.env.BASE || "http://localhost:3000").replace(/\/$/, "");
const ADMIN_KEY = process.env.ADMIN_KEY || "";

const DEMOS = [
  { name: "Demo Ramesh (demo)", district: "Lucknow", craft: "Chikankari embroidery", phone: "9000000001", upiId: "demo.ramesh@okaxis", hue: 20,
    text: "यह हाथ से बनी सफ़ेद चिकनकारी कुर्ती है, सूती कपड़े पर महीन कढ़ाई। कीमत अठारह सौ रुपये।" },
  { name: "Demo Shabana (demo)", district: "Varanasi", craft: "Banarasi silk", phone: "9000000002", upiId: "", hue: 330,
    text: "बनारसी सिल्क का दुपट्टा, हाथ से बुना हुआ, ज़री की बॉर्डर के साथ। दाम दो हज़ार पाँच सौ रुपये।" },
  { name: "Demo Imran (demo)", district: "Moradabad", craft: "Brassware", phone: "9000000003", upiId: "demo.imran@ybl", hue: 45,
    text: "पीतल का हाथ से बना फूलदान, नक्काशी वाला। कीमत साढ़े तीन सौ रुपये।" },
  { name: "Demo Sunita (demo)", district: "Khurja", craft: "Pottery", phone: "9000000004", upiId: "", hue: 200,
    text: "खुर्जा की नीली चीनी मिट्टी की हाथ से रंगी हुई प्याली। डेढ़ सौ रुपये की है।" },
];

/** Tiny PNG encoder: a soft diagonal pattern in one hue. No dependencies. */
function png(hue, w = 480, h = 360) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const hsl = (hh, s, l) => { const a = s * Math.min(l, 1 - l); const f = (n) => { const k = (n + hh / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); }; return [f(0), f(8), f(4)]; };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const band = Math.sin((x + y) / 18) * 0.08 + Math.sin(x / 40) * 0.04;
      const [r, g, b] = hsl(hue, 0.45, 0.62 + band);
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

async function api(path, init) {
  const res = await fetch(BASE + path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(data)}`);
  return data;
}

for (const d of DEMOS) {
  try {
    const reg = await api("/api/artisans", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: d.name, district: d.district, craft: d.craft, phone: d.phone, upiId: d.upiId }),
    });
    const auth = { "x-artisan-id": reg.artisan.id, "x-artisan-token": reg.token };
    if (ADMIN_KEY) {
      await api("/api/admin", { method: "POST", headers: { "content-type": "application/json", "x-admin-key": ADMIN_KEY }, body: JSON.stringify({ action: "verify_artisan", id: reg.artisan.id, by: "seed script" }) });
    }
    const fd = new FormData();
    fd.append("image", new Blob([png(d.hue)], { type: "image/png" }), "demo.png");
    fd.append("text", d.text);
    const draft = await api("/api/draft", { method: "POST", headers: auth, body: fd });
    const pub = await api("/api/publish", { method: "POST", headers: { "content-type": "application/json", ...auth }, body: JSON.stringify({ draftId: draft.draftId, listing: draft.listing }) });
    console.log(`✓ ${d.name}: ${draft.listing.priceInr ? "₹" + draft.listing.priceInr : "NO PRICE"}  ${pub.shopUrl}`);
  } catch (e) {
    console.error(`✗ ${d.name}: ${e.message}`);
  }
}
console.log("\nDone. Open", BASE, "to see them. (Re-running adds duplicates; clear .data/ to start over.)");
