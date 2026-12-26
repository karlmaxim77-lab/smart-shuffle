import type {
  PlaylistAnalysis,
  PlaylistPublishResult,
  SpotifyArtist,
  SpotifyTrack
} from "./types";

const artists: SpotifyArtist[] = [
  { id: "mock-artist-nova", name: "Nova Lane", genres: ["german pop", "indie pop"] },
  { id: "mock-artist-echo", name: "Echo District", genres: ["electronic", "dance"] },
  { id: "mock-artist-mira", name: "Mira Sol", genres: ["r&b", "soul"] },
  { id: "mock-artist-jonas", name: "Jonas Vale", genres: ["hip hop", "rap"] }
];

const tracks: SpotifyTrack[] = [
  ["mock-01", "Nachtlichter", 0, false],
  ["mock-02", "Halfway Home", 1, false],
  ["mock-03", "Blue Hour", 2, false],
  ["mock-04", "Kein Zurück", 3, true],
  ["mock-05", "Neon Signs", 1, false],
  ["mock-06", "Sommerregen", 0, false],
  ["mock-07", "Slow Motion", 2, false],
  ["mock-08", "Lauf Los", 3, false],
  ["mock-09", "Golden Days", 0, false],
  ["mock-10", "Satellite", 1, false],
  ["mock-11", "Alles bleibt", 3, false],
  ["mock-12", "Soft Focus", 2, false],
  ["mock-13", "Ferne Straßen", 0, false],
  ["mock-14", "Afterglow", 1, false],
  ["mock-15", "Gegenwind", 3, true],
  ["mock-16", "Still Here", 2, false],
  ["mock-17", "Morgenrot", 0, false],
  ["mock-18", "Night Drive", 1, false],
  ["mock-19", "Alles auf Anfang", 3, false],
  ["mock-20", "Easy Does It", 2, false],
  ["mock-21", "Später Vielleicht", 0, false],
  ["mock-22", "Pulse Check", 1, false],
  ["mock-23", "Kein Plan", 3, false],
  ["mock-24", "Quiet Lights", 2, false],
  ["mock-25", "City in Motion", 1, false],
  ["mock-26", "Ein guter Tag", 0, false],
  ["mock-27", "Zu weit weg", 3, false],
  ["mock-28", "Paper Planes", 2, false],
  ["mock-29", "Lauter Leben", 0, false],
  ["mock-30", "Heartbeat FM", 1, false],
  ["mock-31", "Keine Eile", 2, false],
  ["mock-32", "Alles im Blick", 3, false],
  ["mock-33", "Open Roads", 0, false],
  ["mock-34", "Midnight Bloom", 1, false],
  ["mock-35", "Wieder wach", 3, false],
  ["mock-36", "Stay a While", 2, false]
].map(([id, name, artistIndex, explicit]) => {
  const artist = artists[Number(artistIndex)];
  return {
    id: String(id),
    uri: `spotify:track:${String(id)}`,
    name: String(name),
    explicit: Boolean(explicit),
    artists: [artist],
    album: { name: `${artist.name} — Singles` },
  } satisfies SpotifyTrack;
});

const playlistDefinitions = [
  { id: "mock-playlist-german", name: "Deutschrap & Pop", indexes: [0, 3, 5, 7, 10, 14, 16, 18, 20, 22, 23, 27, 30, 32, 34] },
  { id: "mock-playlist-night", name: "Night Drive", indexes: [1, 2, 4, 6, 9, 11, 13, 17, 19, 21, 24, 25, 28, 31, 33, 35] },
  { id: "mock-playlist-favorites", name: "Deine Favoriten", indexes: [0, 2, 5, 8, 12, 15, 16, 20, 21, 24, 26, 28, 29, 31, 33] },
  { id: "mock-playlist-workout", name: "Gym Motivation", indexes: [3, 4, 7, 9, 10, 14, 18, 22, 23, 25, 27, 29, 30, 32, 34, 35] }
];

export function createMockAnalysis(): PlaylistAnalysis {
  const topTracks = [tracks[0], tracks[2], tracks[6], tracks[10], tracks[15]];
  const topArtists = artists.slice(0, 3);
  return {
    accountId: "mock-account",
    profile: { id: "mock-account", displayName: "Mara Beispiel" },
    savedTracksLoaded: true,
    artistRecommendationsLoaded: true,
    recentlyPlayedLoaded: true,
    topArtists,
    topTracks,
    recentlyPlayed: [tracks[0], tracks[1]],
    savedTracks: [tracks[0], tracks[2], tracks[5], tracks[8], tracks[11], tracks[15], tracks[19]],
    artistTracks: tracks.filter((track) => !topTracks.some((top) => top.id === track.id)),
    playlists: playlistDefinitions.map((playlist) => ({
      id: playlist.id,
      name: playlist.name,
      snapshotId: `mock-${playlist.id}-v1`,
      trackCount: playlist.indexes.length,
      tracksLoaded: true,
      tracks: playlist.indexes.map((index) => tracks[index])
    }))
  };
}

export async function createMockPlaylist(): Promise<PlaylistPublishResult> {
  return { url: null, isMock: true };
}

export const mockTracks = tracks;
