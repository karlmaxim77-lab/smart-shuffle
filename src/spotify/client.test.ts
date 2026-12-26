import { describe, expect, it } from "vitest";
import { createSpotifyClient } from "./client";

describe("Spotify client mock mode", () => {
  it("provides realistic profile sources and a non-publishing demo export", async () => {
    const client = createSpotifyClient("", true);
    const analysis = await client.analyze();
    const result = await client.createPlaylist("Demo", "Description", analysis.topTracks);

    expect(analysis.accountId).toBe("mock-account");
    expect(analysis.profile?.displayName).toBe("Mara Beispiel");
    expect(analysis.playlists.length).toBeGreaterThan(1);
    expect(analysis.topTracks.length).toBeGreaterThan(0);
    expect(result).toEqual({ url: null, isMock: true });
  });
});
