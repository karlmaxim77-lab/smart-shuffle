import { describe, expect, it } from "vitest";
import { createSpotifyClient } from "./client";

describe("Spotify client mock mode", () => {
  it("provides realistic profile sources and a non-publishing demo export", async () => {
    const client = createSpotifyClient("", true);
    const analysis = await client.analyze();
    const artistTracks = await client.searchArtistTracks(analysis.accountId, "Nova Lane");
    const result = await client.createPlaylist("Demo", "Description", analysis.topTracks);

    expect(analysis.accountId).toBe("mock-account");
    expect(analysis.profile?.displayName).toBe("Mara Beispiel");
    expect(analysis.playlists.length).toBeGreaterThan(1);
    expect(analysis.topTracks.length).toBeGreaterThan(0);
    expect(artistTracks.length).toBeGreaterThan(0);
    expect(artistTracks.every((track) => track.artists.some((artist) => artist.name === "Nova Lane"))).toBe(true);
    expect(result).toEqual({ url: null, isMock: true });
  });
});
