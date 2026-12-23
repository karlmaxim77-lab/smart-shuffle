export interface SpotifyArtist {
  id: string;
  name: string;
}

export interface SpotifyTrack {
  id: string;
  uri: string;
  name: string;
  artists: SpotifyArtist[];
  album?: {
    name: string;
    images?: Array<{ url: string; width?: number; height?: number }>;
  };
  external_urls?: {
    spotify?: string;
  };
}

export interface PlaylistAnalysis {
  topArtists: SpotifyArtist[];
  topTracks: SpotifyTrack[];
  recentlyPlayed: SpotifyTrack[];
  savedTracks: SpotifyTrack[];
  artistTracks: SpotifyTrack[];
}
