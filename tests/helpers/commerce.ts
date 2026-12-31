import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { createLocalDb, createSupabaseDb, type Db } from "../../lib/commerce/db.ts";
import { freshSchema, pgSupabase } from "./pgShim.ts";
import { getPolicy } from "../../lib/commerce/policy.ts";
import type { Deps } from "../../lib/commerce/orderCore.ts";
import type { Directory } from "../../lib/commerce/ports.ts";
import { registerBuyer } from "../../lib/commerce/auth.ts";
import { setGatewayOverrides } from "../../lib/commerce/providers.ts";

export const ADDRESS = { fullName: "Asha Verma", phone: "9876543210", house: "12", street: "Gandhi Marg", city: "Lucknow", district: "Lucknow", state: "Uttar Pradesh", pin: "226001" };

export const fakeDir = (over: { upi?: boolean; price?: number } = {}): Directory & { price: number } => {
  const dir = {
    price: over.price ?? 1800,
    async getArtisan(id: string) {
      return id === "ART-AAAAAA" || id === "ART-BBBBBB" ? { id, name: id === "ART-AAAAAA" ? "Ramesh Kumar" : "Sita Devi", phone: "919999999999", district: "Lucknow", craft: "Chikankari", verified: true, ...(over.upi === false ? {} : { upiId: "ramesh@okaxis" }) } : null;
    },
    async getProduct(id: string) {
      return id === "prod1" ? { id, artisanId: "ART-AAAAAA", published: true, title_hi: "चिकन कुर्ता", title_en: "Chikan kurta", priceInr: dir.price, signature: "sig123", keyId: "k1" } : null;
    },
    async getProductImage() {
      return null;
    },
  };
  return dir;
};

/** Local JSON files by default. With TEST_PG=postgres://... the same tests run against the real SQL in supabase/commerce.sql. */
export async function makeDeps(env: Record<string, string | undefined> = {}, dirOpts: Parameters<typeof fakeDir>[0] = {}): Promise<Deps & { dir: ReturnType<typeof fakeDir>; tmp: string }> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "awaaz-test-"));
  let db: Db = createLocalDb(tmp);
  if (process.env.TEST_PG) db = createSupabaseDb(pgSupabase(await freshSchema(process.env.TEST_PG)), "evidence");
  return { db, dir: fakeDir(dirOpts), policy: getPolicy(env), tmp };
}

export const newBuyer = async (d: Deps, name = "Asha Verma") => {
  const r = await registerBuyer(d.db, { name, phone: "9876543210" });
  return (await d.db.get("buyers", r.buyer.id))! as import("../../lib/commerce/types.ts").Buyer;
};

export const fakeGateway = () => {
  const calls = { charges: 0, refunds: [] as { amount: number; id: string }[] };
  setGatewayOverrides({
    provider: {
      configured: () => true,
      async createCharge(o, p) {
        calls.charges++;
        return { gatewayRef: "plink_test" + calls.charges, paymentUrl: "https://rzp.example/pay/" + o.id, expiresAt: new Date(Date.now() + 3600_000).toISOString() };
      },
      async refund(_p, amount, notes) {
        calls.refunds.push({ amount, id: notes.refund_id });
        return { id: "rfnd_" + calls.refunds.length, status: "processing" as const };
      },
    },
  });
  return calls;
};
