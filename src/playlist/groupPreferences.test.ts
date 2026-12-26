import { afterEach, describe, expect, it, vi } from "vitest";
import { readGroupMembers, saveGroupMembers } from "./groupPreferences";

describe("group preference storage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("persists members and clamps invalid weights when reading saved preferences", () => {
    const values = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value)
      }
    });

    saveGroupMembers([{ id: "a", name: "Alex", weight: 8, artists: ["Nova"], genres: ["pop"] }]);

    expect(readGroupMembers()).toEqual([{
      id: "a",
      name: "Alex",
      weight: 5,
      artists: ["Nova"],
      genres: ["pop"]
    }]);
  });
});
