"use client";
// Tiny IndexedDB wrapper: queued jobs (voice + photo waiting for network) and drafts (AI result waiting for review).
// Falls back to no-ops where IndexedDB is unavailable (private mode), so the app still works online.

export type Job = { id: string; audio: Blob | null; image: Blob; text: string; createdAt: number };
export type DraftItem = {
  draftId: string;
  transcript: string;
  listing: { title_hi: string; title_en: string; description_hi: string; description_en: string; priceInr: number };
  craftCheck: { score: number | null; flagged: boolean; reason: string; mode?: "claude" | "skipped" };
  image: Blob;
  createdAt: number;
};

type StoreName = "jobs" | "drafts";
const DB = "awaaz-dukaan";

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore("jobs", { keyPath: "id" });
        db.createObjectStore("drafts", { keyPath: "draftId" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = fn(db.transaction(store, mode).objectStore(store));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export const addJob = (j: Job) => tx("jobs", "readwrite", (s) => s.put(j));
export const listJobs = async (): Promise<Job[]> => ((await tx("jobs", "readonly", (s) => s.getAll())) as Job[] | null) ?? [];
export const removeJob = (id: string) => tx("jobs", "readwrite", (s) => s.delete(id));

export const saveDraft = (d: DraftItem) => tx("drafts", "readwrite", (s) => s.put(d));
export const listDrafts = async (): Promise<DraftItem[]> =>
  ((await tx("drafts", "readonly", (s) => s.getAll())) as DraftItem[] | null) ?? [];
export const removeDraft = (id: string) => tx("drafts", "readwrite", (s) => s.delete(id));
