import type { BackgroundImportInput } from "./importJob";

type ImportSourcePayload =
  | { source: "file"; file: File }
  | { source: "text"; text: string };

export type ResumableImportInput = ImportSourcePayload & Omit<BackgroundImportInput, "source">;

interface StoredImportPayload {
  id: string;
  source: "file" | "text";
  text?: string;
  file?: Blob;
  fileName?: string;
  fileType?: string;
  lastModified?: number;
  savedAt: number;
}

const DB_NAME = "fasti-import-payloads";
const STORE_NAME = "payloads";
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function hasIndexedDb() {
  return typeof indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase> {
  if (!hasIndexedDb()) return Promise.reject(new Error("IndexedDB unavailable"));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Could not open import payload store"));
  });
  return dbPromise;
}

async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const store = tx.objectStore(STORE_NAME);
    let req: IDBRequest<T> | void;
    try {
      req = work(store);
    } catch (err) {
      reject(err);
      return;
    }
    if (req) {
      req.onerror = () => reject(req?.error || new Error("Import payload operation failed"));
    }
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error || new Error("Import payload transaction failed"));
    tx.onabort = () => reject(tx.error || new Error("Import payload transaction aborted"));
  });
}

export async function saveImportPayload(id: string, input: ImportSourcePayload): Promise<void> {
  const payload: StoredImportPayload = input.source === "file"
    ? {
        id,
        source: "file",
        file: input.file,
        fileName: input.file.name,
        fileType: input.file.type,
        lastModified: input.file.lastModified,
        savedAt: Date.now(),
      }
    : {
        id,
        source: "text",
        text: input.text,
        savedAt: Date.now(),
      };
  await withStore("readwrite", (store) => store.put(payload));
}

export async function loadImportPayload(id: string): Promise<ImportSourcePayload | null> {
  const payload = await withStore<StoredImportPayload>("readonly", (store) => store.get(id));
  if (!payload) return null;
  if (payload.source === "text") return { source: "text", text: payload.text || "" };
  if (!payload.file) return null;
  const file = new File([payload.file], payload.fileName || "upload", {
    type: payload.fileType || payload.file.type || "application/octet-stream",
    lastModified: payload.lastModified || payload.savedAt,
  });
  return { source: "file", file };
}

export async function deleteImportPayload(id: string): Promise<void> {
  try {
    await withStore("readwrite", (store) => store.delete(id));
  } catch {
    // Deleting an import is best-effort cleanup. A private-mode/browser storage
    // failure should never surface after the user asked the job to go away.
  }
}

export async function clearImportPayloads(): Promise<void> {
  await withStore("readwrite", (store) => store.clear());
}
