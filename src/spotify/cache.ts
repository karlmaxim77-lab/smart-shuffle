interface CacheEntry<T> {
  savedAt: number;
  data: T;
}

function getStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

export function readCache<T>(
  key: string,
  maxAgeMs: number,
  now = Date.now()
): T | null {
  try {
    const storage = getStorage();
    const raw = storage?.getItem(key);
    if (!raw) {
      return null;
    }
    const entry: CacheEntry<T> = JSON.parse(raw) as CacheEntry<T>;
    if (typeof entry.savedAt !== "number" || now - entry.savedAt > maxAgeMs) {
      storage?.removeItem(key);
      return null;
    }
    return entry.data;
  } catch {
    return null;
  }
}

export function writeCache<T>(key: string, data: T, now = Date.now()): void {
  try {
    getStorage()?.setItem(key, JSON.stringify({ savedAt: now, data } satisfies CacheEntry<T>));
  } catch {
    // Storage can be unavailable or full; the Spotify response remains usable.
  }
}

export function removeCache(key: string): void {
  try {
    getStorage()?.removeItem(key);
  } catch {
    // The cache is optional when browser storage is unavailable.
  }
}
