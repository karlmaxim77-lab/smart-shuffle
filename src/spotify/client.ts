import {
  analyzeSpotifyLibrary,
  createPublicPlaylist,
  loadArtistRecommendations,
  loadFavoriteHistory,
  loadPlaylistTracks,
  loadSavedTracks,
  searchArtistTracks
} from "./api";
import { createMockAnalysis, createMockPlaylist, mockTracks } from "./mock";
import type {
  PlaylistAnalysis,
  PlaylistPublishResult,
  SpotifyTrack
} from "./types";

export interface SpotifyClient {
  analyze(): Promise<PlaylistAnalysis>;
  loadSavedTracks(accountId: string): Promise<SpotifyTrack[]>;
  loadFavoriteHistory(accountId: string): Promise<SpotifyTrack[]>;
  loadArtistRecommendations(accountId: string): ReturnType<typeof loadArtistRecommendations>;
  searchArtistTracks(accountId: string, artistName: string): Promise<SpotifyTrack[]>;
  loadPlaylistTracks(
    accountId: string,
    playlist: { id: string; snapshotId?: string; tracksLoaded?: boolean; tracks: SpotifyTrack[] }
  ): Promise<SpotifyTrack[]>;
  createPlaylist(name: string, description: string, tracks: SpotifyTrack[]): Promise<PlaylistPublishResult>;
}

export function createSpotifyClient(clientId: string, mockMode: boolean): SpotifyClient {
  if (mockMode) {
    const analyze = async () => createMockAnalysis();
    return {
      analyze,
      loadSavedTracks: async () => createMockAnalysis().savedTracks,
      loadFavoriteHistory: async () => createMockAnalysis().recentlyPlayed,
      loadArtistRecommendations: async () => ({
        topArtists: createMockAnalysis().topArtists,
        artistTracks: createMockAnalysis().artistTracks
      }),
      searchArtistTracks: async (_accountId, artistName) => mockTracks.filter((track) =>
        track.artists.some((artist) => artist.name.toLocaleLowerCase().includes(artistName.toLocaleLowerCase()))
      ),
      loadPlaylistTracks: async (_accountId, playlist) => (
        createMockAnalysis().playlists.find((item) => item.id === playlist.id)?.tracks ?? []
      ),
      createPlaylist: async () => createMockPlaylist()
    };
  }

  return {
    analyze: () => analyzeSpotifyLibrary(clientId),
    loadSavedTracks: (accountId) => loadSavedTracks(clientId, accountId),
    loadFavoriteHistory: (accountId) => loadFavoriteHistory(clientId, accountId),
    loadArtistRecommendations: (accountId) => loadArtistRecommendations(clientId, accountId),
    searchArtistTracks: (accountId, artistName) => searchArtistTracks(clientId, accountId, artistName),
    loadPlaylistTracks: (accountId, playlist) => loadPlaylistTracks(clientId, accountId, playlist),
    createPlaylist: async (name, description, tracks) => {
      const result = await createPublicPlaylist(clientId, name, description, tracks);
      return { url: result.url, isMock: false };
    }
  };
}

export { mockTracks };
