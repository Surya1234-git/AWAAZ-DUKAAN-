import { registerBuyer } from "@/lib/commerce/auth";
import { getDb } from "@/lib/commerce/db";
import { handle, json, limit, readJson } from "@/lib/commerce/http";

// Creates a buyer profile (name + mobile). The returned token is shown once and kept on the buyer's device.
export const POST = (req: Request) =>
  handle(async () => {
    await limit(req, "buyer-register", 10, 3600_000);
    const b = await readJson(req);
    const r = await registerBuyer(getDb(), { name: b.name, phone: b.phone });
    return json({ buyer: r.buyer, token: r.token }, 201);
  });
