import { afterEach, describe, expect, it, vi } from "vitest";
import { readCache, writeCache } from "./cache";

function localStorageMock(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    get length() { return values.size; }
  };
}

describe("Spotify response cache", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stores timestamped entries and expires stale data", () => {
    vi.stubGlobal("window", { localStorage: localStorageMock() });
    writeCache("test", { tracks: ["saved"] }, 1_000);

    expect(readCache("test", 500, 1_499)).toEqual({ tracks: ["saved"] });
    expect(readCache("test", 500, 1_501)).toBeNull();
  });

  it("ignores malformed cache entries", () => {
    const storage = localStorageMock();
    storage.setItem("broken", "{");
    vi.stubGlobal("window", { localStorage: storage });

    expect(readCache("broken", 1_000)).toBeNull();
  });
});
