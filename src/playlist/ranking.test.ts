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
    playlists: [],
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

  it("deduplicates different Spotify IDs for the same title and main artist", () => {
    const original = { ...track("original"), name: "My Song" };
    const albumCopy = { ...track("album-copy"), name: "MY SONG" };
    const result = rankCandidates(analysis({
      savedTracks: [original],
      playlists: [{ id: "playlist-1", name: "Playlist", tracks: [albumCopy] }]
    }));

    expect(result).toHaveLength(1);
  });

  it("uses selected playlists as a candidate source", () => {
    const first = { ...track("first"), name: "First" };
    const second = { ...track("second"), name: "Second" };
    const result = rankCandidates(analysis({
      playlists: [
        { id: "one", name: "One", tracks: [first] },
        { id: "two", name: "Two", tracks: [second] }
      ]
    }), {
      includeSavedTracks: false,
      includeArtistTracks: false,
      playlistIds: ["two"]
    });

    expect(result.map((item) => item.id)).toEqual(["second"]);
  });

  it("uses every playlist and excludes other sources for an all-playlists mix request", () => {
    const saved = track("saved");
    const artist = track("artist");
    const first = track("first");
    const second = track("second");
    const result = rankCandidates(analysis({
      savedTracks: [saved],
      artistTracks: [artist],
      playlists: [
        { id: "one", name: "One", tracks: [first] },
        { id: "two", name: "Two", tracks: [second] }
      ]
    }), { request: "Mix aus allen Playlists" });

    expect(result.map((item) => item.id)).toEqual(["first", "second"]);
  });

  it("mixes liked songs with all playlists when both sources are requested", () => {
    const saved = track("saved");
    const playlistTrack = track("playlist");
    const artist = track("artist");
    const result = rankCandidates(analysis({
      savedTracks: [saved],
      artistTracks: [artist],
      playlists: [{ id: "one", name: "One", tracks: [playlistTrack] }]
    }), { request: "Mix aus allen Playlists plus Lieblingssongs" });

    expect(result.map((item) => item.id)).toEqual(["playlist", "saved"]);
  });

  it("keeps recognized playlist sources for a partially understood prompt", () => {
    const saved = track("saved");
    const first = track("first");
    const second = track("second");
    const result = rankCandidates(analysis({
      savedTracks: [saved],
      playlists: [
        { id: "one", name: "One", tracks: [first] },
        { id: "two", name: "Two", tracks: [second] }
      ]
    }), { request: "Mix aus allen Playlists für rainy mood" });

    expect(result.map((item) => item.id)).toEqual(["first", "second"]);
  });

  it("filters Russian requests using Cyrillic text in track metadata", () => {
    const russian = { ...track("russian"), name: "Привет" };
    const latin = { ...track("latin"), name: "Privet" };
    const result = rankCandidates(analysis({
      artistTracks: [russian, latin]
    }), { request: "nur russische Lieder" });

    expect(result.map((item) => item.id)).toEqual(["russian"]);
  });

  it("does not leave unfiltered tracks when a language and genre request is unsupported", () => {
    const result = rankCandidates(analysis({
      artistTracks: [track("one"), track("two")]
    }), { request: "nur deutsche Rap Songs" });

    expect(result).toEqual([]);
  });

  it("uses a matching curated playlist as the source for a genre request", () => {
    const germanRap = track("german-rap");
    const pop = track("pop");
    const result = rankCandidates(analysis({
      savedTracks: [track("saved")],
      artistTracks: [track("artist")],
      playlists: [
        { id: "german-rap", name: "Deutscher Rap", tracks: [germanRap] },
        { id: "pop", name: "Pop", tracks: [pop] }
      ]
    }), { request: "nur deutsche Rap Songs" });

    expect(result.map((item) => item.id)).toEqual(["german-rap"]);
  });

  it("does not return unrelated tracks for a genre request without a matching playlist", () => {
    const result = rankCandidates(analysis({
      playlists: [{ id: "pop", name: "Pop", tracks: [track("pop")] }]
    }), { request: "nur deutsche Rap Songs" });

    expect(result).toEqual([]);
  });

  it("does not apply the Cyrillic heuristic to a mixed Russian and genre request", () => {
    const result = rankCandidates(analysis({
      artistTracks: [{ ...track("russian"), name: "Привет" }]
    }), { request: "russisch rap" });

    expect(result).toEqual([]);
  });
});
