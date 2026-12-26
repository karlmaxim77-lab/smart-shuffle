import {
  analyzeSpotifyLibrary,
  createPublicPlaylist,
  loadArtistRecommendations,
  loadFavoriteHistory,
  loadPlaylistTracks,
  loadSavedTracks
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
    loadPlaylistTracks: (accountId, playlist) => loadPlaylistTracks(clientId, accountId, playlist),
    createPlaylist: async (name, description, tracks) => {
      const result = await createPublicPlaylist(clientId, name, description, tracks);
      return { url: result.url, isMock: false };
    }
  };
}

export { mockTracks };
