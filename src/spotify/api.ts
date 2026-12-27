import { getSpotifyAccessToken } from "./auth";
import { readCache, removeCache, writeCache } from "./cache";
import type { PlaylistAnalysis, SpotifyArtist, SpotifyTrack } from "./types";

const API_ROOT = "https://api.spotify.com/v1";
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CONCURRENT_REQUESTS = 2;
const MAX_TRACKS_PER_ADD_REQUEST = 100;
const CACHE_PREFIX = "smart-shuffle:spotify:v1";
const QUOTA_BLOCK_KEY = `${CACHE_PREFIX}:quota-blocked-until`;

interface SpotifyPage<T> {
  items: T[];
  next: string | null;
}

interface SpotifyErrorBody {
  reason?: string;
  error?: {
    message?: string;
    reason?: string;
  };
}

interface SpotifyAlbum {
  id: string;
  name: string;
  images?: Array<{ url: string; width?: number; height?: number }>;
}

interface SpotifyPlaylistSummary {
  id: string;
  name: string;
  snapshot_id: string;
  tracks?: { total?: number };
}

interface SpotifyPlaylistItem {
  track?: SpotifyTrack | null;
  item?: SpotifyTrack | null;
}

export class SpotifyRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason?: string,
    readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "SpotifyRequestError";
  }
}

let activeRequests = 0;
const requestWaiters: Array<() => void> = [];
let quotaFailure: SpotifyRequestError | null = null;
let quotaBlockedUntil: number | null = null;
let rateLimitedUntil = 0;
const activeControllers = new Set<AbortController>();
const inFlight = new Map<string, Promise<unknown>>();
let analysisInFlight: Promise<PlaylistAnalysis> | null = null;

function readQuotaFailure(): SpotifyRequestError | null {
  if (quotaFailure) {
    if (quotaBlockedUntil === null || Date.now() < quotaBlockedUntil) {
      return quotaFailure;
    }
    quotaFailure = null;
    quotaBlockedUntil = null;
    removeCache(QUOTA_BLOCK_KEY);
  }
  const block = readCache<{ until: number | null; retryAfterSeconds: number | null }>(
    QUOTA_BLOCK_KEY,
    Number.MAX_SAFE_INTEGER
  );
  if (!block || (block.until !== null && !Number.isFinite(block.until))
    || (block.retryAfterSeconds !== null && !Number.isFinite(block.retryAfterSeconds))) {
    removeCache(QUOTA_BLOCK_KEY);
    return null;
  }
  if (block.until === null) {
    quotaFailure = new SpotifyRequestError(
      "Spotify-API-Kontingent erschöpft (QUOTA_EXCEEDED). Spotify hat keinen Freigabezeitpunkt mitgeteilt. Weitere Anfragen sind bis zu einem manuellen späteren Versuch gesperrt.",
      429,
      "QUOTA_EXCEEDED"
    );
    return quotaFailure;
  }
  const secondsRemaining = Math.ceil((block.until - Date.now()) / 1000);
  if (secondsRemaining <= 0) {
    removeCache(QUOTA_BLOCK_KEY);
    return null;
  }
  quotaBlockedUntil = block.until;
  quotaFailure = new SpotifyRequestError(
    `Spotify-API-Kontingent erschöpft (QUOTA_EXCEEDED). Bitte warte noch etwa ${secondsRemaining} Sekunden, bevor du erneut analysierst.`,
    429,
    "QUOTA_EXCEEDED",
    secondsRemaining
  );
  return quotaFailure;
}

function cacheKey(accountId: string, key: string): string {
  return `${CACHE_PREFIX}:${encodeURIComponent(accountId)}:${key}`;
}

function acquireRequestSlot(): Promise<void> {
  if (activeRequests < MAX_CONCURRENT_REQUESTS) {
    activeRequests += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => requestWaiters.push(resolve));
}

function releaseRequestSlot(): void {
  const next = requestWaiters.shift();
  if (next) {
    next();
  } else {
    activeRequests -= 1;
  }
}

function retryAfterSeconds(response: Response): number | undefined {
  const value = response.headers.get("Retry-After");
  if (!value) {
    return undefined;
  }
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds));
}

async function waitForRateLimit(): Promise<void> {
  while (rateLimitedUntil > Date.now()) {
    await wait(rateLimitedUntil - Date.now());
  }
}

async function readErrorBody(response: Response): Promise<SpotifyErrorBody> {
  try {
    return await response.json() as SpotifyErrorBody;
  } catch {
    return {};
  }
}

export async function spotifyRequest<T>(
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

  const currentQuotaFailure = readQuotaFailure();
  if (currentQuotaFailure) {
    throw currentQuotaFailure;
  }

  await acquireRequestSlot();
  try {
    const activeQuotaFailure = readQuotaFailure();
    if (activeQuotaFailure) {
      throw activeQuotaFailure;
    }
    await waitForRateLimit();
    const quotaAfterWait = readQuotaFailure();
    if (quotaAfterWait) {
      throw quotaAfterWait;
    }
    const accessToken = await getSpotifyAccessToken(clientId);
    const controller = new AbortController();
    activeControllers.add(controller);
    let response: Response;
    try {
      response = await fetch(url, {
        ...options,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
          ...options.headers
        }
      });
    } catch (error: unknown) {
      if (quotaFailure) {
        throw quotaFailure;
      }
      throw error;
    } finally {
      activeControllers.delete(controller);
    }

    if (response.ok) {
      return await response.json() as T;
    }

    const body = await readErrorBody(response);
    if (response.status === 429) {
      const retryAfter = retryAfterSeconds(response);
      const reason = body.reason ?? body.error?.reason;
      if (reason === "QUOTA_EXCEEDED") {
        const waitMessage = retryAfter === undefined
          ? "Spotify hat keine Wartezeit für die Freigabe mitgeteilt."
          : `Spotify nennt eine Wartezeit von ${retryAfter} Sekunden.`;
        quotaFailure = new SpotifyRequestError(
          `Spotify-API-Kontingent erschöpft (QUOTA_EXCEEDED). ${waitMessage} Es wird nicht automatisch erneut angefragt.`,
          response.status,
          reason,
          retryAfter
        );
        if (retryAfter !== undefined) {
          quotaBlockedUntil = Date.now() + retryAfter * 1000;
        } else {
          quotaBlockedUntil = null;
        }
        writeCache(QUOTA_BLOCK_KEY, {
          until: quotaBlockedUntil,
          retryAfterSeconds: retryAfter ?? null
        });
        for (const activeController of activeControllers) {
          activeController.abort();
        }
        throw quotaFailure;
      }

      if (retryAfter === undefined) {
        throw new SpotifyRequestError(
          "Kurzzeitiges Spotify-Rate-Limit (HTTP 429). Spotify hat keinen gültigen Retry-After-Wert mitgeliefert; deshalb wird nicht automatisch erneut angefragt.",
          response.status,
          reason,
          retryAfter
        );
      }
      rateLimitedUntil = Math.max(rateLimitedUntil, Date.now() + retryAfter * 1000);
      throw new SpotifyRequestError(
        `Kurzzeitiges Spotify-Rate-Limit (HTTP 429). Bitte warte ${retryAfter} Sekunden und starte danach einen neuen Versuch.`,
        response.status,
        reason,
        retryAfter
      );
    }
    if (response.status === 401) {
      throw new Error("Spotify hat die Sitzung abgelehnt. Bitte trenne das Konto und verbinde es erneut.");
    }
    throw new Error(body.error?.message ?? `Spotify-Fehler (${response.status}).`);
  } finally {
    releaseRequestSlot();
  }
}

export function resetSpotifyQuotaState(): void {
  quotaFailure = null;
  quotaBlockedUntil = null;
  rateLimitedUntil = 0;
  removeCache(QUOTA_BLOCK_KEY);
}

function fetchCached<T>(accountId: string, key: string, fetcher: () => Promise<T>): Promise<T> {
  const storageKey = cacheKey(accountId, key);
  const cached = readCache<T>(storageKey, CACHE_TTL_MS);
  if (cached !== null) {
    return Promise.resolve(cached);
  }
  const existing = inFlight.get(storageKey);
  if (existing) {
    return existing as Promise<T>;
  }
  const request = fetcher().then((value) => {
    writeCache(storageKey, value);
    return value;
  }).finally(() => inFlight.delete(storageKey));
  inFlight.set(storageKey, request);
  return request;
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

async function getAllPlaylists(clientId: string): Promise<SpotifyPlaylistSummary[]> {
  const playlists: SpotifyPlaylistSummary[] = [];
  let next: string | null = `${API_ROOT}/me/playlists?limit=50&fields=items(id,name,snapshot_id,tracks(total)),next`;
  while (next) {
    const page: SpotifyPage<SpotifyPlaylistSummary> = await spotifyRequest(clientId, next);
    playlists.push(...page.items);
    next = page.next;
  }
  return playlists;
}

async function getAllPlaylistTracks(clientId: string, playlistId: string): Promise<SpotifyTrack[]> {
  const tracks: SpotifyTrack[] = [];
  let next: string | null =
    `${API_ROOT}/playlists/${encodeURIComponent(playlistId)}/items?limit=50`;
  while (next) {
    const page: SpotifyPage<SpotifyPlaylistItem> = await spotifyRequest(clientId, next);
    tracks.push(...page.items.flatMap((item) => {
      const track = item.track ?? item.item;
      return track ? [track] : [];
    }));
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

async function fetchSpotifyLibraryAnalysis(clientId: string): Promise<PlaylistAnalysis> {
  const profile = await spotifyRequest<{ id: string; display_name?: string }>(clientId, "/me");
  const accountId = profile.id;
  const [summaries, topTracks] = await Promise.all([
    fetchCached(accountId, "playlists", () => getAllPlaylists(clientId)),
    fetchCached(accountId, "top-tracks", async () =>
      (await spotifyRequest<SpotifyPage<SpotifyTrack>>(
        clientId,
        "/me/top/tracks?limit=50&time_range=medium_term"
      )).items
    )
  ]);
  const playlists = summaries.map((playlist) => {
    const cached = readCache<{ snapshotId: string; tracks: SpotifyTrack[] }>(
      cacheKey(accountId, `playlist-tracks:${encodeURIComponent(playlist.id)}`),
      Number.MAX_SAFE_INTEGER
    );
    const tracksLoaded = cached?.snapshotId === playlist.snapshot_id;
    return {
      id: playlist.id,
      name: playlist.name,
      snapshotId: playlist.snapshot_id,
      trackCount: playlist.tracks?.total ?? 0,
      tracksLoaded,
      tracks: tracksLoaded ? cached.tracks : []
    };
  });

  return {
    accountId,
    profile: { id: accountId, displayName: profile.display_name },
    savedTracksLoaded: false,
    artistRecommendationsLoaded: false,
    recentlyPlayedLoaded: false,
    topArtists: [],
    topTracks,
    recentlyPlayed: [],
    savedTracks: [],
    artistTracks: [],
    playlists
  };
}

export function analyzeSpotifyLibrary(clientId: string): Promise<PlaylistAnalysis> {
  if (analysisInFlight) {
    return analysisInFlight;
  }
  analysisInFlight = fetchSpotifyLibraryAnalysis(clientId).finally(() => {
    analysisInFlight = null;
  });
  return analysisInFlight;
}

export async function loadPlaylistTracks(
  clientId: string,
  accountId: string,
  playlist: { id: string; snapshotId?: string; tracksLoaded?: boolean; tracks: SpotifyTrack[] }
): Promise<SpotifyTrack[]> {
  if (playlist.tracksLoaded) {
    return playlist.tracks;
  }
  const key = cacheKey(accountId, `playlist-tracks:${encodeURIComponent(playlist.id)}`);
  const cached = readCache<{ snapshotId: string; tracks: SpotifyTrack[] }>(
    key,
    Number.MAX_SAFE_INTEGER
  );
  if (cached && cached.snapshotId === playlist.snapshotId) {
    return cached.tracks;
  }
  const existing = inFlight.get(key);
  if (existing) {
    return existing as Promise<SpotifyTrack[]>;
  }
  const request = getAllPlaylistTracks(clientId, playlist.id).then((tracks) => {
    if (playlist.snapshotId) {
      writeCache(key, { snapshotId: playlist.snapshotId, tracks });
    }
    return tracks;
  }).finally(() => inFlight.delete(key));
  inFlight.set(key, request);
  return request;
}

export function loadSavedTracks(clientId: string, accountId: string): Promise<SpotifyTrack[]> {
  return fetchCached(accountId, "saved-tracks", () => getAllSavedTracks(clientId));
}

export async function loadFavoriteHistory(
  clientId: string,
  accountId: string
): Promise<SpotifyTrack[]> {
  return fetchCached(accountId, "recently-played", async () =>
    (await spotifyRequest<{ items: Array<{ track: SpotifyTrack }> }>(
      clientId,
      "/me/player/recently-played?limit=50"
    )).items.map((item) => item.track)
  );
}

export async function loadArtistRecommendations(
  clientId: string,
  accountId: string
): Promise<{ topArtists: SpotifyArtist[]; artistTracks: SpotifyTrack[] }> {
  return fetchCached(accountId, "artist-recommendations", async () => {
    const topArtists = (await spotifyRequest<SpotifyPage<SpotifyArtist>>(
      clientId,
      "/me/top/artists?limit=10&time_range=medium_term"
    )).items;
    const artistTracks = await getArtistCatalogTracks(clientId, topArtists);
    return { topArtists, artistTracks };
  });
}

export function searchArtistTracks(
  clientId: string,
  accountId: string,
  artistName: string
): Promise<SpotifyTrack[]> {
  const query = artistName.trim();
  if (!query) {
    return Promise.resolve([]);
  }
  return fetchCached(accountId, `artist-search:${query.toLocaleLowerCase()}`, async () => {
    const params = new URLSearchParams({
      q: `artist:"${query}"`,
      type: "track",
      limit: "50"
    });
    const page = await spotifyRequest<SpotifyPage<SpotifyTrack>>(
      clientId,
      `/search?${params.toString()}`
    );
    return page.items;
  });
}

export async function createPublicPlaylist(
  clientId: string,
  name: string,
  description: string,
  tracks: SpotifyTrack[]
): Promise<{ id: string; url: string }> {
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

  if (!playlist.external_urls?.spotify) {
    throw new Error("Die Playlist wurde erstellt, aber Spotify lieferte keinen Playlist-Link.");
  }
  let addedCount = 0;
  for (let index = 0; index < tracks.length; index += MAX_TRACKS_PER_ADD_REQUEST) {
    const batch = tracks.slice(index, index + MAX_TRACKS_PER_ADD_REQUEST);
    try {
      await spotifyRequest(clientId, `/playlists/${encodeURIComponent(playlist.id)}/items`, {
        method: "POST",
        body: JSON.stringify({ uris: batch.map((track) => track.uri) })
      });
      addedCount += batch.length;
    } catch (reason: unknown) {
      const details = reason instanceof Error ? reason.message : "Unbekannter Spotify-Fehler.";
      throw new PlaylistExportError(
        `Spotify hat ${addedCount} von ${tracks.length} Titeln hinzugefügt. ${details}`,
        playlist.external_urls.spotify,
        addedCount,
        tracks.length
      );
    }
  }
  return { id: playlist.id, url: playlist.external_urls.spotify };
}

export class PlaylistExportError extends Error {
  constructor(
    message: string,
    readonly playlistUrl: string,
    readonly addedCount: number,
    readonly totalCount: number
  ) {
    super(message);
    this.name = "PlaylistExportError";
  }
}
