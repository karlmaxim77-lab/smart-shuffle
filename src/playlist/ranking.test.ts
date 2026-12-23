import { describe, expect, it } from "vitest";
import { rankCandidates } from "./ranking";
import type { PlaylistAnalysis, SpotifyTrack } from "../spotify/types";

function track(id: string, artistId = "artist-1"): SpotifyTrack {
  return {
    id,
    uri: `spotify:track:${id}`,
    name: `Track ${id}`,
    artists: [{ id: artistId, name: "Artist" }]
  };
}

function analysis(overrides: Partial<PlaylistAnalysis> = {}): PlaylistAnalysis {
  return {
    topArtists: [{ id: "artist-1", name: "Artist" }],
    topTracks: [],
    recentlyPlayed: [],
    savedTracks: [],
    artistTracks: [],
    ...overrides
  };
}

describe("rankCandidates", () => {
  it("removes recently played tracks and deduplicates candidates", () => {
    const recent = track("recent");
    const shared = track("shared");
    const result = rankCandidates(analysis({
      recentlyPlayed: [recent],
      artistTracks: [recent, shared],
      savedTracks: [shared, track("saved", "other")]
    }));

    expect(result.map((item) => item.id)).toEqual(["shared", "saved"]);
  });

  it("ranks tracks outside top tracks above familiar ones", () => {
    const lessFamiliar = track("fresh");
    const familiar = track("top");
    const result = rankCandidates(analysis({
      topTracks: [familiar],
      artistTracks: [familiar, lessFamiliar]
    }));

    expect(result[0].id).toBe("fresh");
    expect(result[1].reason).toContain("niedriger eingestuft");
  });

  it("returns an empty list when there are no candidates", () => {
    expect(rankCandidates(analysis())).toEqual([]);
  });
});
