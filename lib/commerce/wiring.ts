// Production wiring: connects the commerce layer to the EXISTING artisan/product store (read-only) and the commerce database.
import { getStore } from "../store";
import { getDb } from "./db.ts";
import { getPolicy } from "./policy.ts";
import type { Directory } from "./ports.ts";
import type { Deps } from "./orderCore.ts";

const directory: Directory = {
  async getArtisan(id) {
    const a = await getStore().getArtisan(id).catch(() => null);
    return a ? { id: a.id, name: a.name, phone: a.phone, district: a.district, craft: a.craft, upiId: a.upiId, verified: a.verified } : null;
  },
  async getProduct(id) {
    const p = await getStore().getProduct(id).catch(() => null);
    return p ? { id: p.id, artisanId: p.artisanId, published: p.status === "published", title_hi: p.listing.title_hi, title_en: p.listing.title_en, priceInr: p.listing.priceInr, signature: p.signature, keyId: p.keyId } : null;
  },
  async getProductImage(id) {
    return getStore().getImage(id).catch(() => null);
  },
};

export const deps = (): Deps => ({ db: getDb(), dir: directory, policy: getPolicy() });
