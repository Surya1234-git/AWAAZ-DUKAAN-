// Browser-side helpers: who the visitor is on this device, and a fetch wrapper that attaches the right credentials.
// Credentials live in localStorage like the artisan's already do. They are only ever sent to our own API (CSP: connect-src 'self').
export type BuyerProfile = { id: string; token: string; name: string; phone: string };
export type ArtisanProfile = { id: string; token: string; name: string };

const read = <T,>(k: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(k) || "null") as T | null;
  } catch {
    return null;
  }
};
export const getBuyer = (): BuyerProfile | null => read<BuyerProfile>("awaaz.buyer");
export const getArtisan = (): ArtisanProfile | null => {
  const p = read<ArtisanProfile>("awaaz.profile");
  return p?.id && p?.token ? p : null;
};
export const saveBuyer = (b: BuyerProfile): void => {
  try {
    localStorage.setItem("awaaz.buyer", JSON.stringify(b));
  } catch {
    /* storage blocked */
  }
};
export const forgetBuyer = (): void => {
  try {
    localStorage.removeItem("awaaz.buyer");
  } catch {
    /* storage blocked */
  }
};

export type Who = "buyer" | "artisan" | "auto";
export type ApiResult<T> = { ok: boolean; status: number; data: T & { error?: string; message?: string } };

const headersFor = (who: "buyer" | "artisan"): Record<string, string> | null => {
  if (who === "buyer") {
    const b = getBuyer();
    return b ? { "x-buyer-id": b.id, "x-buyer-token": b.token } : null;
  }
  const a = getArtisan();
  return a ? { "x-artisan-id": a.id, "x-artisan-token": a.token } : null;
};

/** `who: "auto"` tries the buyer profile first, then the artisan profile. That is how one complaint page serves both sides. */
export async function api<T = Record<string, unknown>>(url: string, opts: { method?: string; body?: unknown; form?: FormData; who?: Who } = {}): Promise<ApiResult<T>> {
  const order: ("buyer" | "artisan")[] = opts.who === "artisan" ? ["artisan"] : opts.who === "buyer" || !opts.who ? ["buyer"] : ["buyer", "artisan"];
  let last: ApiResult<T> = { ok: false, status: 401, data: { error: "auth_required" } as ApiResult<T>["data"] };
  for (const w of order) {
    const h = headersFor(w);
    if (!h) continue;
    const init: RequestInit = { method: opts.method ?? (opts.body || opts.form ? "POST" : "GET"), headers: { ...h, ...(opts.body ? { "content-type": "application/json" } : {}) }, body: opts.form ?? (opts.body ? JSON.stringify(opts.body) : undefined) };
    try {
      const res = await fetch(url, init);
      const data = (await res.json().catch(() => ({}))) as ApiResult<T>["data"];
      last = { ok: res.ok, status: res.status, data };
      if (res.ok || (res.status !== 404 && res.status !== 401)) return last;
    } catch {
      last = { ok: false, status: 0, data: { error: "network", message: "No connection. Check your internet and try again." } as ApiResult<T>["data"] };
    }
  }
  return last;
}

export const newKey = (): string => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
