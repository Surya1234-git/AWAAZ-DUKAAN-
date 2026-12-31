// How the commerce layer reads the EXISTING artisan/product store without modifying it.
// Production wiring is in wiring.ts (uses getStore()). Tests pass fakes.
export type ArtisanInfo = { id: string; name: string; phone: string; district: string; craft: string; upiId?: string; verified: boolean };
export type ProductInfo = {
  id: string;
  artisanId: string;
  published: boolean;
  title_hi: string;
  title_en: string;
  priceInr: number;
  signature?: string;
  keyId?: string;
};
export interface Directory {
  getArtisan(id: string): Promise<ArtisanInfo | null>;
  getProduct(id: string): Promise<ProductInfo | null>;
  getProductImage(id: string): Promise<{ bytes: Buffer; mime: string } | null>;
}
