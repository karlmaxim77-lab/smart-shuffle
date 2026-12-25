import { describe, expect, it } from "vitest";
import { getLocalRequestHint, rankCandidates, selectPreviewTracks } from "./ranking";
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

  it("moves familiar tracks ahead of new suggestions when the familiarity slider is low", () => {
    const familiar = track("familiar");
    const newSuggestion = track("new-suggestion", "other-artist");
    const data = analysis({
      topTracks: [familiar],
      savedTracks: [familiar],
      artistTracks: [newSuggestion]
    });

    expect(rankCandidates(data, { noveltyPreference: 0 }).map((item) => item.id))
      .toEqual(["familiar", "new-suggestion"]);
    expect(rankCandidates(data, { noveltyPreference: 100 }).map((item) => item.id))
      .toEqual(["new-suggestion", "familiar"]);
  });

  it("explains playlist source and prompt matching with short reason tags", () => {
    const rapTrack = track("rap-track", "other-artist");
    const result = rankCandidates(analysis({
      playlists: [{ id: "rap", name: "Deutscher Rap", tracks: [rapTrack] }]
    }), { request: "Nur Deutschrap" });

    expect(result[0].reasonTags).toEqual(["Aus Playlist Deutscher Rap"]);
  });

  it("adds a prompt-match reason tag for a local track filter", () => {
    const result = rankCandidates(analysis({
      savedTracks: [{ ...track("song"), name: "Blue Monday" }]
    }), { request: "titel: Blue" });

    expect(result[0].reasonTags).toContain("Passend zum Prompt");
  });

  it("removes preview exclusions and fills the requested number of slots", () => {
    const result = rankCandidates(analysis({
      savedTracks: [track("first"), track("second"), track("third")]
    }));

    expect(selectPreviewTracks(result, 2, ["first"]).map((item) => item.id))
      .toEqual(["second", "third"]);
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

  it("uses only non-recent saved songs for the forgotten favorites prompt", () => {
    const recentlyPlayedFavorite = track("recent-favorite");
    const olderFavorite = track("older-favorite");
    const result = rankCandidates(analysis({
      recentlyPlayed: [recentlyPlayedFavorite],
      savedTracks: [recentlyPlayedFavorite, olderFavorite],
      artistTracks: [track("recommendation")]
    }), { request: "Vergessene Favoriten" });

    expect(result.map((item) => item.id)).toEqual(["older-favorite"]);
    expect(getLocalRequestHint("Vergessene Favoriten", analysis()))
      .toContain("keinen vollständigen Hörverlauf");
  });

  it("uses a curated gym playlist without inferring track energy metadata", () => {
    const gymTrack = track("gym-track", "other-artist");
    const otherTrack = track("other-track", "other-artist");
    const result = rankCandidates(analysis({
      playlists: [
        { id: "gym", name: "Gym Motivation", tracks: [gymTrack] },
        { id: "chill", name: "Chill", tracks: [otherTrack] }
      ]
    }), { request: "Energiegeladen fürs Gym" });

    expect(result.map((item) => item.id)).toEqual(["gym-track"]);
  });

  it("does not return unrelated tracks for the gym prompt without a matching playlist", () => {
    const result = rankCandidates(analysis({
      savedTracks: [track("saved")],
      playlists: [{ id: "chill", name: "Chill", tracks: [track("chill")] }]
    }), { request: "Energiegeladen fürs Gym" });

    expect(result).toEqual([]);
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
