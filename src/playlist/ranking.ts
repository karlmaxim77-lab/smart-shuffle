import type { PlaylistAnalysis, SpotifyTrack } from "../spotify/types";

export interface RankedTrack extends SpotifyTrack {
  score: number;
  reason: string;
}

export function rankCandidates(analysis: PlaylistAnalysis): RankedTrack[] {
  const recentIds = new Set(analysis.recentlyPlayed.map((track) => track.id));
  const topTrackIds = new Set(analysis.topTracks.map((track) => track.id));
  const topArtistIds = new Set(analysis.topArtists.map((artist) => artist.id));
  const savedTrackIds = new Set(analysis.savedTracks.map((track) => track.id));
  const candidates = new Map<string, SpotifyTrack>();

  for (const track of [...analysis.artistTracks, ...analysis.savedTracks]) {
    if (track.id && track.uri && !recentIds.has(track.id) && !candidates.has(track.id)) {
      candidates.set(track.id, track);
    }
  }

  return [...candidates.values()]
    .map((track) => {
      const isTopTrack = topTrackIds.has(track.id);
      const matchesTopArtist = track.artists.some((artist) => topArtistIds.has(artist.id));
      const isSaved = savedTrackIds.has(track.id);
      const score = (isTopTrack ? -40 : 20) + (matchesTopArtist ? 20 : 0) + (isSaved ? 0 : 10);
      const reason = isTopTrack
        ? "In deinen Top-Tracks - deshalb niedriger eingestuft."
        : matchesTopArtist
          ? "Aus dem Katalog eines deiner Top-Künstler und nicht in deinen Top-Tracks."
          : "Gespeichert, aber nicht in deinen Top-Tracks.";

      return { ...track, score, reason };
    })
    .sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));
}
