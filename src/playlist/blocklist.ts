import type { SpotifyTrack } from "../spotify/types";

const STORAGE_KEY = "smart-shuffle:blocked-tracks:v1";

export interface BlockedTrack {
  id: string;
  name: string;
  artist: string;
}

export function readBlockedTracks(): BlockedTrack[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is BlockedTrack =>
      typeof item === "object"
      && item !== null
      && typeof item.id === "string"
      && typeof item.name === "string"
      && typeof item.artist === "string"
    );
  } catch {
    return [];
  }
}

export function saveBlockedTracks(tracks: BlockedTrack[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tracks));
  } catch {
    // The blocklist remains usable for the current session if storage is unavailable.
  }
}

export function toBlockedTrack(track: SpotifyTrack): BlockedTrack {
  return {
    id: track.id,
    name: track.name,
    artist: track.artists.map((artist) => artist.name).join(", ")
  };
}
