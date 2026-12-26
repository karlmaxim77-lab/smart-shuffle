export interface SpotifyArtist {
  id: string;
  name: string;
  genres?: string[];
}

export interface SpotifyTrack {
  id: string;
  uri: string;
  name: string;
  artists: SpotifyArtist[];
  explicit?: boolean;
  album?: {
    name: string;
    images?: Array<{ url: string; width?: number; height?: number }>;
  };
  external_urls?: {
    spotify?: string;
  };
}

export interface SpotifyPlaylist {
  id: string;
  name: string;
  snapshotId?: string;
  trackCount?: number;
  tracksLoaded?: boolean;
  tracks: SpotifyTrack[];
}

export interface SpotifyProfile {
  id: string;
  displayName?: string;
}

export interface PlaylistAnalysis {
  accountId: string;
  profile?: SpotifyProfile;
  savedTracksLoaded?: boolean;
  artistRecommendationsLoaded?: boolean;
  recentlyPlayedLoaded?: boolean;
  topArtists: SpotifyArtist[];
  topTracks: SpotifyTrack[];
  recentlyPlayed: SpotifyTrack[];
  savedTracks: SpotifyTrack[];
  artistTracks: SpotifyTrack[];
  playlists: SpotifyPlaylist[];
}

export interface PlaylistPublishResult {
  url: string | null;
  isMock: boolean;
}
