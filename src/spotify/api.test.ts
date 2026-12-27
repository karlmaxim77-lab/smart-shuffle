import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeSpotifyLibrary,
  createPublicPlaylist,
  loadPlaylistTracks,
  PlaylistExportError,
  resetSpotifyQuotaState,
  searchArtistTracks,
  SpotifyRequestError,
  spotifyRequest
} from "./api";

vi.mock("./auth", () => ({
  getSpotifyAccessToken: vi.fn(async () => "test-token")
}));

function response(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

function localStorageMock(): Storage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
    clear: () => values.clear(),
    key: (index) => [...values.keys()][index] ?? null,
    get length() { return values.size; }
  };
}

describe("Spotify API requests and cache", () => {
  afterEach(() => {
    resetSpotifyQuotaState();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits for Retry-After before sending a later request after a 429", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: { reason: "RATE_LIMITED" } }, 429, { "Retry-After": "2" }))
      .mockResolvedValueOnce(response({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const result = spotifyRequest<{ ok: boolean }>("client", "/me");
    const rejected = expect(result).rejects.toThrow("Bitte warte 2 Sekunden");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await rejected;
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const nextRequest = spotifyRequest<{ ok: boolean }>("client", "/next");
    await vi.advanceTimersByTimeAsync(1);

    await expect(nextRequest).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("pauses every request during a Retry-After cooldown", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: { message: "Too many requests" } }, 429, { "Retry-After": "2" }))
      .mockImplementation(async () => response({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const limited = spotifyRequest("client", "/limited");
    const limitedError = expect(limited).rejects.toThrow("Bitte warte 2 Sekunden");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await limitedError;

    const second = spotifyRequest("client", "/second");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(second).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a 429 without a valid Retry-After header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      response({ error: { message: "Too many requests" } }, 429)
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(spotifyRequest("client", "/me"))
      .rejects.toThrow("keinen gültigen Retry-After-Wert");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("searches Spotify's catalog for an artist name as one encoded query", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ items: [], next: null }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(searchArtistTracks("client", "account", "Bruno Mars")).resolves.toEqual([]);

    const requestedUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(requestedUrl.pathname).toBe("/v1/search");
    expect(requestedUrl.searchParams.get("q")).toBe('artist:"Bruno Mars"');
    expect(requestedUrl.searchParams.get("type")).toBe("track");
    expect(requestedUrl.searchParams.get("limit")).toBe("50");
  });

  it("stops immediately and blocks queued requests for QUOTA_EXCEEDED", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { localStorage: localStorageMock() });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: { reason: "QUOTA_EXCEEDED" } }, 429, { "Retry-After": "3600" }))
      .mockResolvedValueOnce(response({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const requestError = await spotifyRequest("client", "/me").catch((error: unknown) => error);

    expect(requestError).toBeInstanceOf(SpotifyRequestError);
    expect((requestError as Error).message).toContain("Kontingent erschöpft");
    expect((requestError as SpotifyRequestError).retryAfterSeconds).toBe(3600);
    await expect(spotifyRequest("client", "/me")).rejects.toBe(requestError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(3_600_000);
    await expect(spotifyRequest("client", "/me")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("persists QUOTA_EXCEEDED without a Retry-After until the user manually clears the lock", async () => {
    const storage = localStorageMock();
    vi.stubGlobal("window", { localStorage: storage });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: { reason: "QUOTA_EXCEEDED" } }, 429))
      .mockResolvedValueOnce(response({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(spotifyRequest("client", "/me"))
      .rejects.toThrow("keine Wartezeit");
    await expect(spotifyRequest("client", "/me"))
      .rejects.toThrow("QUOTA_EXCEEDED");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(storage.length).toBe(1);

    resetSpotifyQuotaState();
    await expect(spotifyRequest("client", "/me")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aborts in-flight requests when Spotify reports QUOTA_EXCEEDED", async () => {
    vi.stubGlobal("window", { localStorage: localStorageMock() });
    const fetchMock = vi.fn((input: URL | RequestInfo, init?: RequestInit) => {
      if (String(input).endsWith("/quota")) {
        return Promise.resolve(response(
          { error: { reason: "QUOTA_EXCEEDED" } },
          429,
          { "Retry-After": "600" }
        ));
      }
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const results = await Promise.allSettled([
      spotifyRequest("client", "/quota"),
      spotifyRequest("client", "/in-flight")
    ]);

    expect(results.every((result) => result.status === "rejected")).toBe(true);
    expect(results.map((result) => result.status === "rejected" ? result.reason : null)
      .every((reason) => reason instanceof SpotifyRequestError && reason.reason === "QUOTA_EXCEEDED"))
      .toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry a normal rate limit and waits before the next request", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: { reason: "RATE_LIMITED" } }, 429, { "Retry-After": "2" }))
      .mockResolvedValueOnce(response({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    const rejected = expect(spotifyRequest("client", "/me"))
      .rejects.toThrow("Bitte warte 2 Sekunden");
    await vi.advanceTimersByTimeAsync(0);
    await rejected;
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const nextRequest = spotifyRequest("client", "/me");
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(nextRequest).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("limits concurrent Spotify requests to two", async () => {
    let active = 0;
    let maximumActive = 0;
    const fetchMock = vi.fn(async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolve) => globalThis.setTimeout(resolve, 5));
      active -= 1;
      return response({ ok: true });
    });
    vi.stubGlobal("fetch", fetchMock);

    await Promise.all(Array.from({ length: 8 }, () => spotifyRequest("client", "/me")));

    expect(maximumActive).toBe(2);
  });

  it("adds exported tracks in batches of at most 100", async () => {
    const batchSizes: number[] = [];
    const fetchMock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      if (String(input).endsWith("/me/playlists")) {
        return response({ id: "created", external_urls: { spotify: "https://open.spotify.com/playlist/created" } });
      }
      const body = JSON.parse(String(init?.body)) as { uris: string[] };
      batchSizes.push(body.uris.length);
      return response({ snapshot_id: `snapshot-${batchSizes.length}` });
    });
    vi.stubGlobal("fetch", fetchMock);
    const tracks = Array.from({ length: 205 }, (_, index) => ({
      id: `track-${index}`,
      uri: `spotify:track:track-${index}`,
      name: `Track ${index}`,
      artists: [{ id: "artist", name: "Artist" }]
    }));

    await expect(createPublicPlaylist("client", "Mix", "Description", tracks))
      .resolves.toEqual({ id: "created", url: "https://open.spotify.com/playlist/created" });
    expect(batchSizes).toEqual([100, 100, 5]);
  });

  it("reports the created playlist and completed count when a later export batch fails", async () => {
    let addCalls = 0;
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      if (String(input).endsWith("/me/playlists")) {
        return response({ id: "created", external_urls: { spotify: "https://open.spotify.com/playlist/created" } });
      }
      addCalls += 1;
      return addCalls === 1
        ? response({ snapshot_id: "first-batch" })
        : response({ error: { message: "Request failed" } }, 500);
    });
    vi.stubGlobal("fetch", fetchMock);
    const tracks = Array.from({ length: 101 }, (_, index) => ({
      id: `track-${index}`,
      uri: `spotify:track:track-${index}`,
      name: `Track ${index}`,
      artists: [{ id: "artist", name: "Artist" }]
    }));

    const error = await createPublicPlaylist("client", "Mix", "Description", tracks)
      .then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(PlaylistExportError);
    expect(error).toMatchObject({ addedCount: 100, totalCount: 101 });
    expect((error as PlaylistExportError).playlistUrl).toBe("https://open.spotify.com/playlist/created");
  });

  it("caches playlist metadata and tracks until the playlist snapshot changes", async () => {
    vi.stubGlobal("window", { localStorage: localStorageMock() });
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = String(input);
      if (url.endsWith("/v1/me")) {
        return response({ id: "account" });
      }
      if (url.includes("/v1/me/playlists")) {
        return response({
          items: [{ id: "playlist", name: "Mix", snapshot_id: "snapshot-1", tracks: { total: 1 } }],
          next: null
        });
      }
      if (url.includes("/v1/me/top/tracks")) {
        return response({ items: [], next: null });
      }
      if (url.includes("/v1/playlists/playlist/items")) {
        return response({
          items: [{
            track: {
              id: `track-${fetchMock.mock.calls.length}`,
              uri: "spotify:track:test",
              name: "Test",
              artists: [{ id: "artist", name: "Artist" }]
            }
          }],
          next: null
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = await analyzeSpotifyLibrary("client");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const again = await analyzeSpotifyLibrary("client");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(first.playlists[0].tracksLoaded).toBe(false);
    expect(again.playlists[0].snapshotId).toBe("snapshot-1");

    const playlist = { id: "playlist", snapshotId: "snapshot-1", tracksLoaded: false, tracks: [] };
    await loadPlaylistTracks("client", "account", playlist);
    await loadPlaylistTracks("client", "account", playlist);
    expect(fetchMock).toHaveBeenCalledTimes(5);

    await loadPlaylistTracks("client", "account", { ...playlist, snapshotId: "snapshot-2" });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("locks concurrent analysis calls to the same in-flight analysis", async () => {
    const fetchMock = vi.fn(async (input: URL | RequestInfo) => {
      const url = String(input);
      if (url.endsWith("/v1/me")) return response({ id: "locked-account" });
      if (url.includes("/v1/me/playlists")) return response({ items: [], next: null });
      if (url.includes("/v1/me/top/tracks")) return response({ items: [], next: null });
      throw new Error(`Unexpected URL: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const first = analyzeSpotifyLibrary("client");
    const second = analyzeSpotifyLibrary("client");
    expect(first).toBe(second);
    await expect(first).resolves.toMatchObject({ accountId: "locked-account" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
