import { getSpotifyAccessToken } from "./auth";
import type { PlaylistAnalysis, SpotifyArtist, SpotifyTrack } from "./types";

const API_ROOT = "https://api.spotify.com/v1";

interface SpotifyPage<T> {
  items: T[];
  next: string | null;
}

interface SpotifyErrorBody {
  error?: {
    message?: string;
  };
}

interface SpotifyAlbum {
  id: string;
  name: string;
  images?: Array<{ url: string; width?: number; height?: number }>;
}

async function spotifyRequest<T>(
  clientId: string,
  pathOrUrl: string,
  options: RequestInit = {}
): Promise<T> {
  const url = pathOrUrl.startsWith("https://")
    ? new URL(pathOrUrl)
    : new URL(`${API_ROOT}${pathOrUrl}`);
  if (url.origin !== new URL(API_ROOT).origin || !url.pathname.startsWith("/v1/")) {
    throw new Error("Spotify lieferte einen ungueltigen API-Link.");
  }

  const accessToken = await getSpotifyAccessToken(clientId);
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...options.headers
    }
  });

  if (!response.ok) {
    let body: SpotifyErrorBody = {};
    try {
      body = await response.json() as SpotifyErrorBody;
    } catch {
      body = {};
    }

    if (response.status === 429) {
      throw new Error("Spotify hat die Anfrage begrenzt. Bitte warte kurz und versuche es erneut.");
    }
    if (response.status === 401) {
      throw new Error("Spotify hat die Sitzung abgelehnt. Bitte trenne das Konto und verbinde es erneut.");
    }
    throw new Error(body.error?.message ?? `Spotify-Fehler (${response.status}).`);
  }

  return response.json() as Promise<T>;
}

async function getAllSavedTracks(clientId: string): Promise<SpotifyTrack[]> {
  const tracks: SpotifyTrack[] = [];
  let next: string | null = `${API_ROOT}/me/tracks?limit=50`;
  while (next) {
    const page: SpotifyPage<{ track: SpotifyTrack | null }> =
      await spotifyRequest(clientId, next);
    tracks.push(...page.items.flatMap((item) => item.track ? [item.track] : []));
    next = page.next;
  }
  return tracks;
}

async function getArtistCatalogTracks(
  clientId: string,
  artists: SpotifyArtist[]
): Promise<SpotifyTrack[]> {
  const artistPages = await Promise.all(
    artists.slice(0, 8).map((artist) =>
      spotifyRequest<SpotifyPage<SpotifyAlbum>>(
        clientId,
        `/artists/${encodeURIComponent(artist.id)}/albums?include_groups=album,single&limit=3`
      )
    )
  );
  const albums = artistPages.flatMap((page) => page.items);
  const trackPages: SpotifyPage<SpotifyTrack>[] = [];
  for (let index = 0; index < albums.length; index += 4) {
    const batch = albums.slice(index, index + 4);
    trackPages.push(...await Promise.all(
      batch.map((album) =>
        spotifyRequest<SpotifyPage<SpotifyTrack>>(
          clientId,
          `/albums/${encodeURIComponent(album.id)}/tracks?limit=50`
        )
      )
    ));
  }

  return trackPages.flatMap((page, index) =>
    page.items.map((track) => ({
      ...track,
      album: { name: albums[index].name, images: albums[index].images }
    }))
  );
}

export async function analyzeSpotifyLibrary(clientId: string): Promise<PlaylistAnalysis> {
  const [artistPage, trackPage, recentPage, savedTracks] = await Promise.all([
    spotifyRequest<SpotifyPage<SpotifyArtist>>(clientId, "/me/top/artists?limit=10&time_range=medium_term"),
    spotifyRequest<SpotifyPage<SpotifyTrack>>(clientId, "/me/top/tracks?limit=50&time_range=medium_term"),
    spotifyRequest<{ items: Array<{ track: SpotifyTrack }> }>(
      clientId,
      "/me/player/recently-played?limit=50"
    ),
    getAllSavedTracks(clientId)
  ]);

  const topArtists = artistPage.items;
  const artistTracks = await getArtistCatalogTracks(clientId, topArtists);

  return {
    topArtists,
    topTracks: trackPage.items,
    recentlyPlayed: recentPage.items.map((item) => item.track),
    savedTracks,
    artistTracks
  };
}

export async function createPublicPlaylist(
  clientId: string,
  name: string,
  description: string,
  tracks: SpotifyTrack[]
): Promise<string> {
  if (tracks.length === 0) {
    throw new Error("Die Vorschau enthaelt keine Titel.");
  }

  const playlist = await spotifyRequest<{ id: string; external_urls?: { spotify?: string } }>(
    clientId,
    "/me/playlists",
    {
      method: "POST",
      body: JSON.stringify({ name, description, public: true })
    }
  );
  if (!playlist.id) {
    throw new Error("Spotify hat die Playlist erstellt, aber keine Playlist-ID zurueckgegeben.");
  }

  try {
    await spotifyRequest(clientId, `/playlists/${encodeURIComponent(playlist.id)}/items`, {
      method: "POST",
      body: JSON.stringify({ uris: tracks.map((track) => track.uri) })
    });
  } catch (reason: unknown) {
    const details = reason instanceof Error ? reason.message : "Unbekannter Spotify-Fehler.";
    throw new Error(`Die Playlist wurde erstellt, aber Titel konnten nicht hinzugefuegt werden: ${details}`);
  }

  if (!playlist.external_urls?.spotify) {
    throw new Error("Die Playlist wurde erstellt, aber Spotify lieferte keinen Playlist-Link.");
  }
  return playlist.external_urls.spotify;
}
