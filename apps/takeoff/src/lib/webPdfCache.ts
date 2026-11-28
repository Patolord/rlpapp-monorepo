/**
 * Cloud PDF URI helpers (`cloud://<storageId>`) plus an IndexedDB cache so
 * reopening plants on the web is instant after the first download.
 */

export const CLOUD_PDF_PREFIX = "cloud://";

export function isCloudPdfPath(path: string | null | undefined): path is `cloud://${string}` {
  return typeof path === "string" && path.startsWith(CLOUD_PDF_PREFIX);
}

export function cloudPdfStorageId(path: string): string | null {
  if (!isCloudPdfPath(path)) return null;
  const id = path.slice(CLOUD_PDF_PREFIX.length).trim();
  return id.length > 0 ? id : null;
}

export function cloudPdfPath(storageId: string): string {
  return `${CLOUD_PDF_PREFIX}${storageId}`;
}

/** Signed download URLs resolved for the current session (storageId -> URL). */
const signedUrlCache = new Map<string, string>();
/** Original file names for cloud PDFs (storageId -> fileName), used for display. */
const fileNameCache = new Map<string, string>();

export function rememberCloudPdf(storageId: string, url: string | null, fileName?: string): void {
  if (url) signedUrlCache.set(storageId, url);
  if (fileName) fileNameCache.set(storageId, fileName);
}

export function getRememberedCloudPdfUrl(storageId: string): string | undefined {
  return signedUrlCache.get(storageId);
}

export function getRememberedCloudPdfName(storageId: string): string | undefined {
  return fileNameCache.get(storageId);
}

export function clearRememberedCloudPdfs(): void {
  signedUrlCache.clear();
  fileNameCache.clear();
}

const DB_NAME = "rlp-takeoff-pdfs";
const STORE_NAME = "pdfs";
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openPdfCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function getCachedPdfBytes(storageId: string): Promise<Uint8Array | null> {
  const db = await openPdfCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(storageId);
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof Uint8Array) resolve(val);
        else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
        else resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedPdfBytes(storageId: string, bytes: Uint8Array): Promise<void> {
  const db = await openPdfCacheDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(bytes, storageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
