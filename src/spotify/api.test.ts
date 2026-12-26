import { afterEach, describe, expect, it, vi } from "vitest";
import {
  analyzeSpotifyLibrary,
  loadPlaylistTracks,
  resetSpotifyQuotaState,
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

  it("waits for Retry-After before retrying a normal 429", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: { reason: "RATE_LIMITED" } }, 429, { "Retry-After": "2" }))
      .mockResolvedValueOnce(response({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const result = spotifyRequest<{ ok: boolean }>("client", "/me");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("pauses every request during a Retry-After cooldown", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: { message: "Too many requests" } }, 429, { "Retry-After": "2" }))
      .mockImplementation(async () => response({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);

    const limited = spotifyRequest("client", "/limited");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const second = spotifyRequest("client", "/second");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(Promise.all([limited, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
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

  it("stops after three total attempts for a normal rate limit", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(
      response({ error: { reason: "RATE_LIMITED" } }, 429, { "Retry-After": "0" })
    );
    vi.stubGlobal("fetch", fetchMock);
    const request = spotifyRequest("client", "/me");
    const rejected = expect(request).rejects.toThrow("Kurzzeitiges Spotify-Rate-Limit");

    await vi.runAllTimersAsync();
    await rejected;
    expect(fetchMock).toHaveBeenCalledTimes(3);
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
});
