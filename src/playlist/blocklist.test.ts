import { afterEach, describe, expect, it, vi } from "vitest";
import { readBlockedTracks, saveBlockedTracks } from "./blocklist";

describe("track blocklist storage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("persists blocked items and ignores malformed saved data", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value)
      }
    });
    const blocked = [{ id: "track-1", name: "Song", artist: "Artist" }];

    saveBlockedTracks(blocked);
    expect(readBlockedTracks()).toEqual(blocked);
    values.set("smart-shuffle:blocked-tracks:v1", "not-json");
    expect(readBlockedTracks()).toEqual([]);
  });
});
