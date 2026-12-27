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
    accountId: "test-account",
    savedTracksLoaded: true,
    artistRecommendationsLoaded: true,
    recentlyPlayedLoaded: true,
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

  it("leaves replacement slots empty when auto-fill is off", () => {
    const result = rankCandidates(analysis({
      savedTracks: [track("first"), track("second"), track("third")]
    }));

    expect(selectPreviewTracks(result, 2, ["first"], false).map((item) => item.id))
      .toEqual(["second"]);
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

  it("filters the exact artist from artist suggestions and top tracks", () => {
    const jazeekTrack = (id: string, name: string, featured = false): SpotifyTrack => ({
      ...track(id),
      name,
      artists: featured
        ? [{ id: "other-artist", name: "Other Artist" }, { id: "jazeek", name: "Jazeek" }]
        : [{ id: "jazeek", name: "Jazeek" }]
    });
    const acMilan: SpotifyTrack = {
      ...track("ac-milan"),
      name: "AC Milan",
      artists: [
        { id: "luciano", name: "Luciano" },
        { id: "amo49", name: "Amo49" },
        { id: "lolito", name: "Lolito" }
      ]
    };
    const data = analysis({
      topTracks: [jazeekTrack("top-jazeek", "Top Song")],
      savedTracks: [jazeekTrack("saved-jazeek", "Saved Song")],
      artistTracks: [jazeekTrack("suggested-jazeek", "Suggested Song")],
      playlists: [
        {
          id: "mixed-artists",
          name: "Luciano x Reezy x Jazeek x Sosa",
          tracks: [acMilan, jazeekTrack("playlist-jazeek", "Playlist Song", true)]
        },
        {
          id: "unselected",
          name: "Other Playlist",
          tracks: [jazeekTrack("other-playlist-jazeek", "Another Jazeek Song")]
        }
      ]
    });
    const result = rankCandidates(data, {
      request: "nur jazeek lieder",
      includeSavedTracks: false,
      includeArtistTracks: false,
      playlistIds: ["mixed-artists"]
    });

    expect(result.map((item) => item.id).sort()).toEqual(["suggested-jazeek", "top-jazeek"]);
    expect(result.some((item) => item.name === "AC Milan")).toBe(false);
    expect(result[0].reasonTags).toContain("Passend zum Prompt");
    expect(getLocalRequestHint("nur jazeek lieder", data))
      .toContain("Künstlersuche: jazeek");
  });

  it("treats a plain multi-word artist name as an artist filter", () => {
    const brunoTrack: SpotifyTrack = {
      ...track("bruno-song"),
      name: "Uptown Funk",
      artists: [{ id: "bruno-mars", name: "Bruno Mars" }]
    };
    const unrelatedTrack = track("unrelated");
    const data = analysis({
      artistTracks: [brunoTrack, unrelatedTrack],
      playlists: [{ id: "mix", name: "My Mix", tracks: [brunoTrack, unrelatedTrack] }]
    });

    expect(rankCandidates(data, { request: "Bruno Mars" }).map((item) => item.id))
      .toEqual(["bruno-song"]);
    expect(getLocalRequestHint("Bruno Mars", data)).toContain("Künstlersuche: Bruno Mars");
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

  it("applies explicit and never-suggest hard filters and adds group-match reasons", () => {
    const personTrack: SpotifyTrack = {
      ...track("person-song"),
      artists: [{ id: "artist-a", name: "Nova Lane" }]
    };
    const result = rankCandidates(analysis({
      savedTracks: [
        personTrack,
        { ...track("explicit-song"), explicit: true },
        track("blocked-song")
      ]
    }), {
      excludeExplicit: true,
      blockedTrackIds: ["blocked-song"],
      softPreferences: { groupPeople: [{ name: "Person A", artists: ["Nova Lane"] }] }
    });

    expect(result.map((item) => item.id)).toEqual(["person-song"]);
    expect(result[0].reasonTags).toContain("Match zu Person A");
  });

  it("weights group matches and recognizes member genre preferences", () => {
    const weightedArtist = {
      ...track("weighted"),
      artists: [{ id: "artist-heavy", name: "Nova Lane", genres: ["indie pop"] }]
    };
    const lighterArtist = {
      ...track("lighter"),
      artists: [{ id: "artist-light", name: "Echo District", genres: ["dance"] }]
    };
    const result = rankCandidates(analysis({
      savedTracks: [lighterArtist, weightedArtist]
    }), {
      softPreferences: {
        groupPeople: [
          { name: "Alex", artists: ["Nova Lane"], genres: [], weight: 4 },
          { name: "Sam", artists: [], genres: ["dance"], weight: 1 }
        ]
      }
    });

    expect(result.map((item) => item.id)).toEqual(["weighted", "lighter"]);
    expect(result[0].reasonTags).toContain("Match zu Alex");
    expect(result[1].reasonTags).toContain("Match zu Sam");
  });

  it("treats selected language and genre as hard evidence-based filters", () => {
    const germanRap: SpotifyTrack = {
      ...track("german-rap", "rap-artist"),
      name: "Nacht und Tag",
      artists: [{ id: "rap-artist", name: "Rap Artist", genres: ["german hip hop"] }]
    };
    const unrelated = track("other");
    const result = rankCandidates(analysis({ savedTracks: [germanRap, unrelated] }), {
      hardFilters: { language: "de", genre: "rap" }
    });

    expect(result.map((item) => item.id)).toEqual(["german-rap"]);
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

  it("falls back to the best available tracks for an unsupported language and genre request", () => {
    const result = rankCandidates(analysis({
      artistTracks: [track("one"), track("two")]
    }), { request: "nur deutsche Rap Songs" });

    expect(result.map((item) => item.id)).toEqual(["one", "two"]);
    expect(result[0].reasonTags).toContain("Näherungsweise gefiltert");
  });

  it("best-effort matches German songs and expands beyond the selected playlist", () => {
    const germanSong = {
      ...track("german-song", "german-artist"),
      name: "Nacht und Tag"
    };
    const unrelatedSong = {
      ...track("unrelated-song", "other-artist"),
      name: "The Blue Sky"
    };
    const songFromUnselectedPlaylist = {
      ...track("unselected-german-song", "german-artist"),
      name: "Abendlicht"
    };
    const topTrack = {
      ...track("german-top-track", "german-artist"),
      name: "Morgen kommt"
    };
    const data = analysis({
      topArtists: [{ id: "german-artist", name: "Band", genres: ["german pop"] }],
      topTracks: [topTrack],
      savedTracks: [germanSong],
      playlists: [
        { id: "gym", name: "Gym", tracks: [unrelatedSong] },
        { id: "other", name: "Sommer", tracks: [songFromUnselectedPlaylist] }
      ]
    });
    const result = rankCandidates(data, {
      request: "nur deutsche songs",
      includeSavedTracks: false,
      includeArtistTracks: false,
      playlistIds: ["gym"]
    });

    expect(result.map((item) => item.id).sort())
      .toEqual(["german-song", "german-top-track", "unselected-german-song"]);
    expect(result[0].reasonTags).toContain("Näherungsweise gefiltert");
    expect(getLocalRequestHint("nur deutsche songs", data))
      .toContain("Näherungsweise gefiltert nach: deutsche Songs");
  });

  it("best-effort matches a genre against artist genres", () => {
    const rapTrack = {
      ...track("rap", "rap-artist"),
      artists: [{ id: "rap-artist", name: "Rap Artist", genres: ["hip hop"] }]
    };
    const popTrack = {
      ...track("pop", "pop-artist"),
      artists: [{ id: "pop-artist", name: "Pop Artist", genres: ["pop"] }]
    };
    const result = rankCandidates(analysis({ savedTracks: [rapTrack, popTrack] }), {
      request: "nur rap"
    });

    expect(result.map((item) => item.id)).toEqual(["rap"]);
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

  it("shows the best available candidates for a genre request without a matching playlist", () => {
    const result = rankCandidates(analysis({
      playlists: [{ id: "pop", name: "Pop", tracks: [track("pop")] }]
    }), { request: "nur deutsche Rap Songs" });

    expect(result.map((item) => item.id)).toEqual(["pop"]);
    expect(result[0].reasonTags).toContain("Näherungsweise gefiltert");
  });

  it("uses a best-effort fallback for mixed Russian and genre requests", () => {
    const result = rankCandidates(analysis({
      artistTracks: [{ ...track("russian"), name: "Привет" }]
    }), { request: "russisch rap" });

    expect(result.map((item) => item.id)).toEqual(["russian"]);
  });
});
