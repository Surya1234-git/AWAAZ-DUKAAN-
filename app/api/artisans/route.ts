import { getStore } from "@/lib/store";
import { hashToken, json, newArtisanId, newToken, rateLimited, requireArtisan } from "@/lib/server";
import { validUpiId } from "@/lib/upi";
import { toPublicArtisan, type Artisan } from "@/lib/types";

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export async function POST(req: Request) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0] ?? "local";
  // REGISTER_LIMIT_PER_HOUR defaults to 10. Raise it only on a LOCAL server used for the evaluation harness (it needs one artisan per craft).
  if (await rateLimited("register:" + ip, Math.max(1, Number(process.env.REGISTER_LIMIT_PER_HOUR) || 10), 60 * 60_000)) return json({ error: "rate_limited" }, 429);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const name = clean(body.name, 80);
  const district = clean(body.district, 60);
  const craft = clean(body.craft, 80);
  let phone = clean(body.phone, 20).replace(/\D/g, "");
  if (phone.length === 10) phone = "91" + phone;
  if (!name || !district || !craft) return json({ error: "missing_fields" }, 400);
  if (!/^\d{11,15}$/.test(phone)) return json({ error: "bad_phone" }, 400);
  const upiId = clean(body.upiId, 80);
  if (upiId && !validUpiId(upiId)) return json({ error: "bad_upi" }, 400);

  const token = newToken();
  const artisan: Artisan = {
    id: newArtisanId(),
    name,
    district,
    craft,
    phone,
    ...(upiId ? { upiId } : {}),
    verified: false,
    tokenHash: hashToken(token),
    createdAt: new Date().toISOString(),
  };
  await getStore().saveArtisan(artisan);
  return json({ artisan: toPublicArtisan(artisan), token }, 201);
}

// Artisan updates their own UPI ID (empty string removes it).
export async function PATCH(req: Request) {
  const artisan = await requireArtisan(req);
  if (artisan instanceof Response) return artisan;
  const body = (await req.json().catch(() => ({}))) as { upiId?: unknown };
  const upiId = clean(body.upiId, 80);
  if (upiId && !validUpiId(upiId)) return json({ error: "bad_upi" }, 400);
  const next = { ...artisan };
  if (upiId) next.upiId = upiId;
  else delete next.upiId;
  await getStore().saveArtisan(next);
  return json({ ok: true, upiId: next.upiId ?? "" });
}
